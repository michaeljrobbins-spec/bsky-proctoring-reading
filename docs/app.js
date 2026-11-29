/* Proctoring on Bluesky — exploratory dashboard. Post text is untrusted
   input: it is only ever inserted with textContent / D3 .text(). */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const fmtN = d3.format(",");
  const fmtPct = d3.format(".0%");
  const fmtS = d3.format("+.2f");
  const fmtDay = d3.utcFormat("%b %-d, %Y");
  const fmtWeek = d3.utcFormat("%b %-d");
  const parseDay = d3.utcParse("%Y-%m-%d");
  const dayStr = d3.utcFormat("%Y-%m-%d");

  const ROLE_ORDER = ["student", "educator", "parent", "staff", "commentator", "organization", "unclear"];
  const TOOL_ORDER = ["Honorlock", "Proctorio", "Respondus"];
  const SENT = ["negative", "neutral", "positive"];
  const SENT_LABEL = { negative: "Negative", neutral: "Neutral", positive: "Positive" };
  const SRC = { t: "post text", b: "profile bio", o: "same author's other post", a: "account name" };
  const CTX = { link: "matched via linked article", quote: "matched via quoted post" };
  const STOP = new Set(("the and for that this with you your are was but not have has had just they them their what when where who why how all any can could would should will about from into out over than then there these those its it's i'm im i've ive i'd don't dont didn't doesn't isn't can't cant won't wasn't aren't our ours we us my me mine she her he him his hers one get got getting gets make makes made like also even still really very much more most some such only own same too here now again ever every because being been were did does doing done going gone want wants use used using uses take took takes taking yes yeah lol well thing things way ways something anything nothing people person time times day days year years let lets know think see say said says new via amp just which while after before being who's that's there's what's here's").split(" "));
  const DROP = new Set(["honorlock", "proctorio", "respondus", "lockdown", "browser", "honor", "lock", "monitor", "user", "link", "name", "email", "phone"]);

  let ALL = [], META = null, ROLE_LABEL = {}, RULES = {}, THEMES = [], THEME_LABEL = {};
  let W_START, W_END, AUTHOR_N = new Map();
  let filtered = [], undated = [];

  const state = {
    range: null, tools: new Set(), roles: new Set(), sents: new Set(),
    conf: "all", theme: "", q: "", score: "s",
    split: "none", tlMode: "count", unit: "month", groupBy: "role", sort: "new", shown: 20,
  };

  // Color is reserved for sentiment; everything else is ink.
  const colorOf = {
    sentiment: (k) => css({ negative: "--neg", neutral: "--neu", positive: "--pos" }[k]),
  };
  const sentOf = (p) => (state.score === "s2" ? p._l2 : p._l1);
  const scoreOf = (p) => p[state.score];
  const label = (v) => (v >= 0.05 ? "positive" : v <= -0.05 ? "negative" : "neutral");

  // ---------------------------------------------------------------- load
  Promise.all([fetch("data/meta.json"), fetch("data/posts.json")])
    .then(async ([m, p]) => {
      if (!m.ok || !p.ok) throw new Error("missing");
      return [await m.json(), await p.json()];
    })
    .then(([meta, posts]) => init(meta, posts))
    .catch(() => {
      $("#dash").hidden = true;
      const nd = $("#nodata");
      nd.hidden = false;
      nd.textContent = "No dataset has been published yet. Run the “Collect and publish” workflow in the repository's Actions tab, and the dashboard will fill in when it finishes.";
    });

  function init(meta, posts) {
    META = meta;
    ROLE_LABEL = meta.roles.labels;
    meta.roles.rules.forEach((r) => (RULES[r.id] = r));
    THEMES = meta.themes;
    THEMES.forEach((t) => (THEME_LABEL[t.id] = t.label));
    W_START = parseDay(meta.window.start);
    W_END = parseDay(meta.window.end);

    posts.forEach((p) => {
      p._date = parseDay(p.d);
      p._week = +d3.utcMonday.floor(p._date);
      p._month = +d3.utcMonth.floor(p._date);
      p._l1 = label(p.s);
      p._l2 = label(p.s2);
      p._lx = p.x.toLowerCase();
      AUTHOR_N.set(p.a, (AUTHOR_N.get(p.a) || 0) + 1);
    });
    ALL = posts;
    readHash();
    buildFacts();
    buildFilters();
    buildControls();
    update();
    let t;
    new ResizeObserver(() => { clearTimeout(t); t = setTimeout(renderCharts, 120); }).observe($("#dash"));
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", renderCharts);
  }

  // ----------------------------------------------------------- url state
  function writeHash() {
    const h = new URLSearchParams();
    if (state.range) h.set("from", state.range[0]), h.set("to", state.range[1]);
    if (state.tools.size) h.set("tool", [...state.tools].join(","));
    if (state.roles.size) h.set("role", [...state.roles].join(","));
    if (state.sents.size) h.set("sent", [...state.sents].join(","));
    if (state.conf !== "all") h.set("conf", state.conf);
    if (state.theme) h.set("theme", state.theme);
    if (state.q) h.set("q", state.q);
    if (state.score !== "s") h.set("score", state.score);
    const s = h.toString();
    history.replaceState(null, "", s ? "#" + s : location.pathname);
  }
  function readHash() {
    const h = new URLSearchParams(location.hash.slice(1));
    const list = (k, ok) => new Set((h.get(k) || "").split(",").filter((v) => ok.includes(v)));
    if (h.get("from") && h.get("to")) state.range = [h.get("from"), h.get("to")];
    state.tools = list("tool", TOOL_ORDER);
    state.roles = list("role", ROLE_ORDER);
    state.sents = list("sent", SENT);
    if (h.get("conf") === "high") state.conf = "high";
    if (THEME_LABEL[h.get("theme")] || h.get("theme") === "none") state.theme = h.get("theme");
    state.q = (h.get("q") || "").slice(0, 80);
    if (h.get("score") === "s2") state.score = "s2";
  }

  // --------------------------------------------------------- filtering
  function pass(p, skipDate) {
    if (!skipDate && state.range && (p.d < state.range[0] || p.d > state.range[1])) return false;
    if (state.tools.size && !p.tools.some((t) => state.tools.has(t))) return false;
    if (state.roles.size && !state.roles.has(p.role)) return false;
    if (state.conf === "high" && p.rconf !== "high") return false;
    if (state.sents.size && !state.sents.has(sentOf(p))) return false;
    if (state.theme === "none" ? p.th.length : state.theme && !p.th.includes(state.theme)) return false;
    if (state.q && !p._lx.includes(state.q.toLowerCase())) return false;
    return true;
  }

  function update() {
    undated = ALL.filter((p) => pass(p, true));
    filtered = state.range ? undated.filter((p) => p.d >= state.range[0] && p.d <= state.range[1]) : undated;
    state.shown = 20;
    writeHash();
    syncFilterUI();
    renderStatus();
    renderCharts();
    renderPosts();
  }

  // --------------------------------------------------------- header bits
  function buildFacts() {
    const c = META.counts;
    const excl = Object.values(c.excluded || {}).reduce((a, b) => a + b, 0);
    const items = [
      ["Posts", fmtN(c.kept)],
      ["Distinct authors", fmtN(c.unique_authors)],
      ["Removed in cleaning", fmtN(excl)],
      ["Last collected", d3.utcFormat("%b %-d, %Y")(new Date(META.generated_at))],
    ];
    $("#kicker").textContent = `Research explorer · Bluesky · ${d3.utcFormat("%B %Y")(W_START)} to ${d3.utcFormat("%B %Y")(W_END)}`;
    const el = $("#facts");
    items.forEach(([k, v]) => {
      const t = document.createElement("div");
      t.className = "figure";
      const kk = document.createElement("div"); kk.className = "k"; kk.textContent = k;
      const vv = document.createElement("div"); vv.className = "v"; vv.textContent = v;
      t.append(vv, kk);
      el.append(t);
    });
    $("#foot").textContent = `Data covers ${fmtDay(W_START)} to ${fmtDay(W_END)} and was generated ${META.generated_at}. Speaker, sentiment and theme labels are automated guesses; the Methods page explains how each is made and where it goes wrong.`;
  }

  function chip(parent, text, pressed, onClick, color) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.setAttribute("aria-pressed", pressed ? "true" : "false");
    if (color) {
      const sw = document.createElement("span");
      sw.className = "sw";
      sw.style.background = color;
      b.append(sw);
    }
    b.append(text);
    b.addEventListener("click", onClick);
    parent.append(b);
    return b;
  }

  function datePresets() {
    const end = W_END;
    const back = (n, unit) => dayStr(d3.utcDay.offset(unit.offset(end, -n), 1));
    return [
      ["Full year", null],
      ["Last 6 months", [back(6, d3.utcMonth), dayStr(end)]],
      ["Last 3 months", [back(3, d3.utcMonth), dayStr(end)]],
      ["Last 30 days", [dayStr(d3.utcDay.offset(end, -29)), dayStr(end)]],
    ];
  }

  function toggle(set, v) { set.has(v) ? set.delete(v) : set.add(v); }

  function buildFilters() {
    const tg = $("#filter-toggle"), panel = $("#filters");
    tg.addEventListener("click", () => {
      const open = tg.getAttribute("aria-expanded") !== "true";
      tg.setAttribute("aria-expanded", open ? "true" : "false");
      panel.hidden = !open;
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !panel.hidden) { panel.hidden = true; tg.setAttribute("aria-expanded", "false"); tg.focus(); }
    });
    $("#f-conf").addEventListener("change", (e) => { state.conf = e.target.value; update(); });
    const th = $("#f-theme");
    THEMES.forEach((t) => th.append(new Option(t.label, t.id)));
    th.append(new Option("No theme matched", "none"));
    th.addEventListener("change", (e) => { state.theme = e.target.value; update(); });
    let deb;
    $("#f-q").addEventListener("input", (e) => {
      clearTimeout(deb);
      deb = setTimeout(() => { state.q = e.target.value.trim(); update(); }, 200);
    });
    $("#f-score").addEventListener("change", (e) => { state.score = e.target.value; update(); });
    $("#reset").addEventListener("click", () => {
      Object.assign(state, { range: null, tools: new Set(), roles: new Set(), sents: new Set(), conf: "all", theme: "", q: "" });
      $("#f-q").value = "";
      update();
    });
    $("#p-sort").addEventListener("change", (e) => { state.sort = e.target.value; renderPosts(); });
  }

  function syncFilterUI() {
    const d = $("#f-date"); d.replaceChildren();
    let matched = false;
    datePresets().forEach(([name, r]) => {
      const on = JSON.stringify(r) === JSON.stringify(state.range);
      matched = matched || on;
      chip(d, name, on, () => { state.range = r; update(); });
    });
    if (!matched && state.range) {
      chip(d, `${fmtDay(parseDay(state.range[0]))} – ${fmtDay(parseDay(state.range[1]))}`, true, () => { state.range = null; update(); });
    }
    const t = $("#f-tool"); t.replaceChildren();
    TOOL_ORDER.forEach((k) => chip(t, k, state.tools.has(k), () => { toggle(state.tools, k); update(); }));
    const r = $("#f-role"); r.replaceChildren();
    ROLE_ORDER.forEach((k) => chip(r, ROLE_LABEL[k], state.roles.has(k), () => { toggle(state.roles, k); update(); }));
    const s = $("#f-sent"); s.replaceChildren();
    SENT.forEach((k) => chip(s, SENT_LABEL[k], state.sents.has(k), () => { toggle(state.sents, k); update(); }, colorOf.sentiment(k)));
    $("#f-conf").value = state.conf;
    $("#f-theme").value = state.theme;
    $("#f-score").value = state.score;
    if ($("#f-q").value.trim() !== state.q) $("#f-q").value = state.q;
  }

  function renderStatus() {
    const authors = new Set(filtered.map((p) => p.a)).size;
    const el = $("#status");
    el.replaceChildren();
    const b1 = document.createElement("b"); b1.textContent = fmtN(filtered.length);
    const b2 = document.createElement("b"); b2.textContent = fmtN(authors);
    el.append("Showing ", b1, ` of ${fmtN(ALL.length)} posts · `, b2, " authors");
    if (state.score === "s2") el.append(" · topic-masked sentiment");

    const act = $("#active");
    act.replaceChildren();
    const pill = (text, onRemove) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "pill";
      b.setAttribute("aria-label", "Remove filter: " + text);
      const x = document.createElement("span"); x.className = "x"; x.textContent = "×"; x.setAttribute("aria-hidden", "true");
      b.append(text, x);
      b.addEventListener("click", () => { onRemove(); update(); });
      act.append(b);
    };
    if (state.range) pill(`${fmtDay(parseDay(state.range[0]))} – ${fmtDay(parseDay(state.range[1]))}`, () => (state.range = null));
    state.tools.forEach((k) => pill(k, () => state.tools.delete(k)));
    state.roles.forEach((k) => pill(ROLE_LABEL[k], () => state.roles.delete(k)));
    state.sents.forEach((k) => pill(SENT_LABEL[k], () => state.sents.delete(k)));
    if (state.theme) pill(state.theme === "none" ? "No theme" : THEME_LABEL[state.theme], () => (state.theme = ""));
    if (state.conf === "high") pill("High-confidence guesses", () => (state.conf = "all"));
    if (state.q) pill(`“${state.q}”`, () => { state.q = ""; $("#f-q").value = ""; });
    const n = act.children.length + (state.score === "s2" ? 1 : 0);
    const badge = $("#filter-n");
    badge.hidden = !n;
    badge.textContent = n;
    $("#reset").hidden = !act.children.length;
  }

  function seg(container, opts, current, onPick, label) {
    const el = $(container);
    el.replaceChildren();
    el.setAttribute("role", "group");
    if (label) {
      el.setAttribute("aria-label", label);
      const l = document.createElement("span"); l.className = "seg-label"; l.textContent = label;
      el.append(l);
    }
    opts.forEach(([v, name]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = name;
      b.setAttribute("aria-pressed", v === current ? "true" : "false");
      b.addEventListener("click", () => onPick(v));
      el.append(b);
    });
  }
  function buildControls() {
    const draw = () => {
      seg("#tl-unit", [["month", "Month"], ["week", "Week"]], state.unit, (v) => { state.unit = v; draw(); renderTimeline(); }, "Per");
      seg("#tl-mode", [["count", "Count"], ["share", "Share"]], state.tlMode, (v) => { state.tlMode = v; draw(); renderTimeline(); }, "Show");
      seg("#tl-split", [["none", "None"], ["role", "Speaker"], ["tool", "Tool"]], state.split, (v) => { state.split = v; draw(); renderTimeline(); }, "Small multiples by");
      seg("#g-by", [["role", "Speaker"], ["tool", "Tool"], ["theme", "Theme"]], state.groupBy, (v) => { state.groupBy = v; draw(); renderGroups(); }, "Group by");
    };
    draw();
  }

  // ------------------------------------------------------------ helpers
  const tip = $("#tip");
  function showTip(ev, head, rows) {
    tip.replaceChildren();
    const h = document.createElement("div");
    h.className = "h";
    h.textContent = head;
    tip.append(h);
    rows.forEach(([key, val, color]) => {
      const r = document.createElement("div");
      r.className = "row";
      const k = document.createElement("span");
      k.className = "k";
      if (color) { const i = document.createElement("i"); i.style.background = color; k.append(i); }
      k.append(key);
      const b = document.createElement("b");
      b.textContent = val;
      r.append(k, b);
      tip.append(r);
    });
    tip.style.display = "block";
    const pad = 14, w = tip.offsetWidth, hgt = tip.offsetHeight;
    let x = ev.clientX + pad, y = ev.clientY + pad;
    if (x + w > innerWidth - 8) x = ev.clientX - w - pad;
    if (y + hgt > innerHeight - 8) y = ev.clientY - hgt - pad;
    tip.style.left = Math.max(8, x) + "px";
    tip.style.top = Math.max(8, y) + "px";
  }
  const hideTip = () => (tip.style.display = "none");

  function table(el, headers, rows) {
    const t = document.createElement("table");
    const tr = document.createElement("tr");
    headers.forEach((h, i) => {
      const th = document.createElement("th");
      th.textContent = h;
      if (i > 0) th.className = "num";
      tr.append(th);
    });
    const thead = document.createElement("thead");
    thead.append(tr);
    const tb = document.createElement("tbody");
    rows.forEach((r) => {
      const row = document.createElement("tr");
      r.forEach((v, i) => {
        const td = document.createElement("td");
        td.textContent = v;
        if (i > 0) td.className = "num";
        row.append(td);
      });
      tb.append(row);
    });
    t.append(thead, tb);
    $(el).replaceChildren(t);
  }

  function legend(el, items, shape = "rect") {
    const L = $(el);
    L.replaceChildren();
    items.forEach(([name, color, kind]) => {
      const s = document.createElement("span");
      const i = document.createElement("i");
      if ((kind || shape) === "tick") {
        i.style.cssText = `width:2px;height:12px;border-radius:1px;background:${color}`;
      } else i.style.background = color;
      s.append(i, name);
      L.append(s);
    });
  }

  function inkOn(fill) {
    const c = d3.rgb(fill);
    const lum = (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
    return lum > 0.6 ? "#0b0b0b" : "#ffffff";
  }

  // rounded data-end column path (square at baseline)
  function colPath(x, y, w, h, r) {
    r = Math.min(r, w / 2, h);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }
  // rounded data-end bar path (square at left baseline)
  function barPath(x, y, w, h, r) {
    r = Math.min(r, h / 2, w);
    return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
  }

  function emptyChart(el, msg) {
    const e = document.createElement("div");
    e.className = "empty";
    e.textContent = msg || "No posts match these filters. Remove one using the chips in the bar above.";
    $(el).replaceChildren(e);
  }

  function renderCharts() {
    if (!META) return;
    hideTip();
    renderTimeline();
    renderGroups();
    renderHist();
    renderThemes();
    renderWords();
    renderDonuts();
    renderCues();
  }

  // ------------------------------------------------------------ timeline
  function renderTimeline() {
    const el = $("#tl-chart");
    const monthly = state.unit === "month";
    const iv = monthly ? d3.utcMonth : d3.utcMonday;
    const BUCKETS = iv.range(iv.floor(W_START), d3.utcDay.offset(W_END, 1));
    const bkey = (p) => (monthly ? p._month : p._week);
    const bEnd = (b) => d3.utcDay.offset(iv.offset(b, 1), -1); // last day in bucket
    const mult = $("#tl-multiples");
    if (!undated.length) { $("#tl-legend").replaceChildren(); $("#tl-table").replaceChildren(); mult.hidden = true; return emptyChart("#tl-chart"); }
    const keys = SENT;
    const color = (k) => colorOf.sentiment(k);
    const kf = sentOf;
    const byB = new Map(BUCKETS.map((b) => [+b, Object.fromEntries(keys.map((k) => [k, 0]))]));
    undated.forEach((p) => { const r = byB.get(bkey(p)); if (r) r[kf(p)]++; });
    const totals = new Map([...byB].map(([b, r]) => [b, d3.sum(keys, (k) => r[k])]));
    const share = state.tlMode === "share";
    const present = keys.filter((k) => d3.some(byB.values(), (r) => r[k] > 0));
    legend("#tl-legend", present.map((k) => [SENT_LABEL[k], color(k)]));

    const W = el.clientWidth || 800, H = 260, m = { t: monthly ? 22 : 12, r: 8, b: 28, l: 40 };
    const n = BUCKETS.length, step = (W - m.l - m.r) / n;
    const bw = Math.max(1, Math.min(24, step * 0.7)), off = (step - bw) / 2;
    const xi = (i) => m.l + i * step;
    const maxV = share ? 1 : d3.max(totals.values()) || 1;
    const y = d3.scaleLinear([0, maxV], [H - m.b, m.t]).nice();
    const yt = y.ticks(4).filter((d) => share || Number.isInteger(d));

    const svg = d3.create("svg").attr("width", W).attr("height", H).attr("role", "img")
      .attr("aria-label", `Posts per ${state.unit}, stacked by sentiment`);
    svg.append("g").attr("class", "grid").selectAll("line").data(yt).join("line")
      .attr("x1", m.l).attr("x2", W - m.r).attr("y1", (d) => y(d)).attr("y2", (d) => y(d));
    svg.append("g").selectAll("text").data(yt).join("text")
      .attr("x", m.l - 8).attr("y", (d) => y(d)).attr("dy", "0.32em").attr("text-anchor", "end")
      .text((d) => (share ? fmtPct(d) : d3.format("~s")(d)));
    svg.append("line").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y(0)).attr("y2", y(0)).attr("stroke", css("--axis"));

    // x labels: every month (or every other on narrow screens), placed under the bucket that holds the 1st
    const every = W < 560 ? 2 : 1;
    BUCKETS.forEach((b, i) => {
      const first = monthly ? b : d3.utcMonth.ceil(b);
      if (!monthly && +first > +bEnd(b)) return; // week doesn't contain a 1st
      const mi = first.getUTCFullYear() * 12 + first.getUTCMonth();
      if (mi % every) return;
      const lbl = first.getUTCMonth() === 0 || i === 0 ? d3.utcFormat("%b %Y")(first) : d3.utcFormat("%b")(first);
      svg.append("text").attr("x", xi(i) + step / 2).attr("y", H - m.b + 18).attr("text-anchor", monthly ? "middle" : "start").text(lbl);
    });

    const inRange = (b) => !state.range || (dayStr(bEnd(b)) >= state.range[0] && dayStr(b) <= state.range[1]);
    const g = svg.append("g");
    BUCKETS.forEach((b, i) => {
      const r = byB.get(+b), tot = totals.get(+b);
      if (!tot) return;
      let acc = 0;
      const segs = keys.filter((k) => r[k] > 0);
      const col = g.append("g").attr("class", inRange(b) ? null : "dim");
      const x = xi(i) + off;
      segs.forEach((k, j) => {
        const v = share ? r[k] / tot : r[k];
        const y0 = y(acc), y1 = y(acc + v);
        acc += v;
        const top = y1, bot = y0 - (j > 0 ? 2 : 0);
        const h = bot - top;
        if (h <= 0.5) return;
        if (j === segs.length - 1) col.append("path").attr("d", colPath(x, top, bw, h, 4)).attr("fill", color(k));
        else col.append("rect").attr("x", x).attr("y", top).attr("width", bw).attr("height", h).attr("fill", color(k));
      });
      if (monthly && !share) col.append("text").attr("class", "cap").attr("x", x + bw / 2).attr("y", y(tot) - 6).attr("text-anchor", "middle").text(fmtN(tot));
    });

    const hover = svg.append("rect").attr("fill", css("--wash")).attr("y", m.t).attr("height", H - m.b - m.t)
      .attr("width", step).attr("rx", 4).attr("visibility", "hidden").attr("pointer-events", "none");
    hover.lower(); svg.select(".grid").lower();

    const brush = d3.brushX().extent([[m.l, m.t], [W - m.r, H - m.b]])
      .on("end", (ev) => {
        if (!ev.sourceEvent) return;
        if (!ev.selection) { if (state.range) { state.range = null; update(); } return; }
        const [a, c] = ev.selection;
        const i0 = Math.max(0, Math.floor((a - m.l) / step));
        const i1 = Math.min(n - 1, Math.max(i0, Math.ceil((c - m.l) / step) - 1));
        const s = d3.max([BUCKETS[i0], W_START]), e = d3.min([bEnd(BUCKETS[i1]), W_END]);
        state.range = [dayStr(s), dayStr(e)];
        update();
      });
    const bg = svg.append("g").attr("class", "brush").call(brush);
    if (state.range) {
      const i0 = BUCKETS.findIndex((b) => dayStr(bEnd(b)) >= state.range[0]);
      let i1 = BUCKETS.length - 1;
      while (i1 > 0 && dayStr(BUCKETS[i1]) > state.range[1]) i1--;
      if (i0 >= 0 && i1 >= i0) bg.call(brush.move, [xi(i0), xi(i1 + 1)]);
    }
    const fmtB = (b) => (monthly ? d3.utcFormat("%B %Y")(b) : `Week of ${fmtWeek(b)}, ${b.getUTCFullYear()}`);
    svg.on("pointermove", (ev) => {
      const [mx] = d3.pointer(ev);
      const i = Math.floor((mx - m.l) / step);
      if (i < 0 || i >= n) { hover.attr("visibility", "hidden"); return hideTip(); }
      const b = BUCKETS[i], r = byB.get(+b), tot = totals.get(+b);
      hover.attr("x", xi(i)).attr("visibility", "visible");
      const rows = keys.filter((k) => r[k] > 0).reverse()
        .map((k) => [SENT_LABEL[k], share ? `${fmtPct(r[k] / tot)} (${r[k]})` : fmtN(r[k]), color(k)]);
      rows.push(["Total", fmtN(tot)]);
      showTip(ev, fmtB(b), rows);
    }).on("pointerleave", () => { hover.attr("visibility", "hidden"); hideTip(); });

    el.replaceChildren(svg.node());
    renderMultiples(BUCKETS, monthly, bkey, bEnd, inRange, fmtB);
    table("#tl-table", [monthly ? "Month" : "Week starting", ...present.map((k) => SENT_LABEL[k]), "Total"],
      BUCKETS.filter((b) => totals.get(+b)).map((b) => [monthly ? d3.utcFormat("%Y-%m")(b) : dayStr(b), ...present.map((k) => byB.get(+b)[k]), totals.get(+b)]));
  }

  // small multiples: one ink-colored mini chart per speaker group or tool, shared y scale
  function renderMultiples(BUCKETS, monthly, bkey, bEnd, inRange, fmtB) {
    const box = $("#tl-multiples");
    if (state.split === "none") { box.hidden = true; box.replaceChildren(); return; }
    box.hidden = false;
    const groups = state.split === "role"
      ? ROLE_ORDER.map((k) => [ROLE_LABEL[k], undated.filter((p) => p.role === k)])
      : TOOL_ORDER.map((k) => [k, undated.filter((p) => p.tools.includes(k))]);
    const shown = groups.filter(([, ps]) => ps.length);
    const counts = shown.map(([name, ps]) => {
      const c = new Map(BUCKETS.map((b) => [+b, 0]));
      ps.forEach((p) => { const k = bkey(p); if (c.has(k)) c.set(k, c.get(k) + 1); });
      return [name, ps.length, c];
    });
    const ymax = d3.max(counts, ([, , c]) => d3.max(c.values())) || 1;
    box.replaceChildren();
    const fill = css("--series");
    counts.forEach(([name, n, c]) => {
      const cell = el("div", "multiple");
      const h = el("h4", null, name);
      h.append(el("span", null, `${fmtN(n)} post${n === 1 ? "" : "s"}`));
      const chart = el("div", "chart");
      cell.append(h, chart);
      box.append(cell);
      const W = chart.clientWidth || 240, H = 92, m = { t: 6, r: 2, b: 18, l: 2 };
      const step = (W - m.l - m.r) / BUCKETS.length;
      const bw = Math.max(1, Math.min(12, step * 0.7)), off = (step - bw) / 2;
      const y = d3.scaleLinear([0, ymax], [H - m.b, m.t]);
      const svg = d3.create("svg").attr("width", W).attr("height", H).attr("role", "img")
        .attr("aria-label", `${name}: posts per ${monthly ? "month" : "week"}`);
      svg.append("line").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y(0)).attr("y2", y(0)).attr("stroke", css("--axis"));
      BUCKETS.forEach((b, i) => {
        const v = c.get(+b), x = m.l + i * step + off;
        if (v) svg.append("path").attr("class", inRange(b) ? "mark" : "mark dim").attr("d", colPath(x, y(v), bw, y(0) - y(v), Math.min(3, bw / 2))).attr("fill", fill);
        const first = monthly ? b : d3.utcMonth.ceil(b);
        if ((monthly || +first <= +bEnd(b)) && first.getUTCMonth() % 3 === 0 && (monthly || first.getUTCDate() === 1))
          svg.append("text").attr("x", m.l + i * step + step / 2).attr("y", H - 4).attr("text-anchor", "middle").style("font-size", "11px")
            .text(d3.utcFormat(first.getUTCMonth() === 0 ? "%Y" : "%b")(first));
        svg.append("rect").attr("class", "hit").attr("x", m.l + i * step).attr("width", step).attr("y", m.t).attr("height", H - m.b - m.t)
          .on("pointermove", (ev) => showTip(ev, `${name} · ${fmtB(b)}`, [["Posts", fmtN(v), fill]]))
          .on("pointerleave", hideTip);
      });
      chart.append(svg.node());
    });
    const note = el("p", "note", `Same vertical scale in every panel (tallest bar: ${fmtN(ymax)} posts).` +
      (state.split === "tool" ? " A post naming two tools appears in both." : ""));
    note.style.gridColumn = "1 / -1";
    box.append(note);
  }

  // ------------------------------------------------------------- groups
  function renderGroups() {
    legend("#g-legend", SENT.map((k) => [SENT_LABEL[k], colorOf.sentiment(k)]));
    const by = state.groupBy;
    let groups;
    if (by === "role") groups = ROLE_ORDER.map((k) => [k, ROLE_LABEL[k], filtered.filter((p) => p.role === k)]);
    else if (by === "tool") groups = TOOL_ORDER.map((k) => [k, k, filtered.filter((p) => p.tools.includes(k))]);
    else groups = [...THEMES.map((t) => [t.id, t.label, filtered.filter((p) => p.th.includes(t.id))]),
      ["none", "No theme matched", filtered.filter((p) => !p.th.length)]];
    groups = groups.map(([k, name, ps]) => {
      const c = Object.fromEntries(SENT.map((s) => [s, 0]));
      ps.forEach((p) => c[sentOf(p)]++);
      return { k, name, n: ps.length, c, mean: d3.mean(ps, scoreOf) };
    });
    if (!filtered.length) return emptyChart("#g-chart");
    const emptyGroups = groups.filter((g) => !g.n).map((g) => g.name);
    const allGroups = groups;
    groups = groups.filter((g) => g.n);
    const SMALL = 20;

    const el = $("#g-chart");
    const W = el.clientWidth || 500;
    const rowH = 30, bh = 20;
    const lw = Math.min(180, W * 0.36), rw = 96;
    const H = groups.length * rowH + 4;
    const x = d3.scaleLinear([0, 1], [lw, W - rw]);
    const svg = d3.create("svg").attr("width", W).attr("height", H);
    groups.forEach((gp, i) => {
      const y0 = i * rowH + (rowH - bh) / 2;
      const g = svg.append("g");
      g.append("text").attr("class", "lbl").attr("x", lw - 8).attr("y", y0 + bh / 2).attr("dy", "0.32em")
        .attr("text-anchor", "end").text(gp.name);
      g.append("text").attr("class", "val").attr("x", W - rw + 8).attr("y", y0 + bh / 2).attr("dy", "0.32em")
        .text(gp.n < SMALL ? `n = ${fmtN(gp.n)} · small` : "n = " + fmtN(gp.n));
      if (!gp.n) return;
      let acc = 0;
      const segs = SENT.filter((s) => gp.c[s] > 0);
      segs.forEach((s, j) => {
        const share = gp.c[s] / gp.n;
        const xa = x(acc), xb = x(acc + share) - (j < segs.length - 1 ? 2 : 0);
        acc += share;
        const w = Math.max(0, xb - xa);
        const fill = colorOf.sentiment(s);
        const r = g.append("rect").attr("class", "mark").attr("x", xa).attr("y", y0).attr("width", w).attr("height", bh)
          .attr("rx", Math.min(4, w / 2)).attr("fill", fill).style("cursor", "pointer")
          .attr("tabindex", 0).attr("aria-label", `${gp.name}, ${SENT_LABEL[s]}: ${gp.c[s]} posts, ${fmtPct(share)}`);
        const txt = fmtPct(share);
        if (w > 36) g.append("text").attr("class", "in").attr("x", xa + 6).attr("y", y0 + bh / 2).attr("dy", "0.32em")
          .style("fill", inkOn(fill)).text(txt);
        const tipRows = (ev) => showTip(ev, gp.name, [
          [SENT_LABEL[s], `${fmtPct(share)} (${fmtN(gp.c[s])})`, fill],
          ["Mean score", gp.mean == null ? "–" : fmtS(gp.mean)],
        ]);
        r.on("pointermove", tipRows).on("pointerleave", hideTip)
          .on("focus", function () { const b = this.getBoundingClientRect(); tipRows({ clientX: b.right, clientY: b.top }); })
          .on("blur", hideTip)
          .on("click keydown", (ev) => {
            if (ev.type === "keydown" && ev.key !== "Enter" && ev.key !== " ") return;
            ev.preventDefault();
            applyGroupFilter(by, gp.k, s);
          });
      });
    });
    el.replaceChildren(svg.node());
    const notes = [];
    if (groups.some((g) => g.n < SMALL)) notes.push(`Groups marked “small” have fewer than ${SMALL} posts, so a few posts can swing their percentages a lot.`);
    if (emptyGroups.length) notes.push(`No posts in the selection for: ${emptyGroups.join(", ")}.`);
    if (by === "tool") notes.push("A post that names more than one tool counts in each.");
    if (notes.length) { const p = document.createElement("p"); p.className = "note"; p.textContent = notes.join(" "); el.append(p); }
    table("#g-table", ["Group", "Posts", "Negative", "Neutral", "Positive", "Mean score"],
      allGroups.map((g) => [g.name, g.n, g.c.negative, g.c.neutral, g.c.positive, g.mean == null ? "–" : g.mean.toFixed(3)]));
  }
  function applyGroupFilter(by, k, s) {
    const same = state.sents.size === 1 && state.sents.has(s);
    if (by === "role") state.roles = new Set([k]);
    else if (by === "tool") state.tools = new Set([k]);
    else state.theme = k;
    state.sents = same ? new Set() : new Set([s]);
    update();
  }

  // ---------------------------------------------------------- histogram
  function renderHist() {
    if (!filtered.length) return emptyChart("#h-chart");
    const edges = [-1, ...d3.range(-0.95, 0.951, 0.1).map((v) => +v.toFixed(2)), 1.0001];
    const bins = edges.slice(0, -1).map((a, i) => ({ a, b: edges[i + 1], n: 0 }));
    filtered.forEach((p) => {
      const v = scoreOf(p);
      const i = d3.bisectRight(edges, v) - 1;
      bins[Math.max(0, Math.min(bins.length - 1, i))].n++;
    });
    const el = $("#h-chart");
    const W = el.clientWidth || 500, H = 220, m = { t: 10, r: 8, b: 28, l: 44 };
    const x = d3.scaleLinear([-1, 1], [m.l, W - m.r]);
    const y = d3.scaleLinear([0, d3.max(bins, (b) => b.n) || 1], [H - m.b, m.t]).nice();
    const ramp = d3.piecewise(d3.interpolateLab, [css("--neg"), css("--neu"), css("--pos")]);
    const svg = d3.create("svg").attr("width", W).attr("height", H);
    svg.append("g").attr("class", "grid").selectAll("line").data(y.ticks(4)).join("line")
      .attr("x1", m.l).attr("x2", W - m.r).attr("y1", (d) => y(d)).attr("y2", (d) => y(d));
    svg.append("g").selectAll("text").data(y.ticks(4)).join("text").attr("x", m.l - 6).attr("y", (d) => y(d))
      .attr("dy", "0.32em").attr("text-anchor", "end").text(d3.format("~s"));
    svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.b})`)
      .call(d3.axisBottom(x).tickValues([-1, -0.5, 0, 0.5, 1]).tickFormat(d3.format("+.1~f")).tickSize(4))
      .select(".domain").attr("stroke", css("--axis"));
    bins.forEach((b) => {
      const xa = x(b.a) + 1, xb = x(Math.min(1, b.b)) - 1;
      const w = Math.min(24, xb - xa), cx = (xa + xb) / 2;
      const c = ramp(((b.a + Math.min(1, b.b)) / 2 + 1) / 2);
      if (b.n) svg.append("path").attr("class", "mark").attr("d", colPath(cx - w / 2, y(b.n), w, y(0) - y(b.n), 4)).attr("fill", c);
      svg.append("rect").attr("class", "hit").attr("x", xa - 1).attr("width", xb - xa + 2).attr("y", m.t).attr("height", H - m.b - m.t)
        .on("pointermove", (ev) => showTip(ev, `Score ${b.a.toFixed(2)} to ${Math.min(1, b.b).toFixed(2)}`,
          [["Posts", fmtN(b.n), c], ["Share of selection", fmtPct(b.n / filtered.length)]]))
        .on("pointerleave", hideTip);
    });
    el.replaceChildren(svg.node());
    table("#h-table", ["Score from", "to", "Posts"], bins.map((b) => [b.a.toFixed(2), Math.min(1, b.b).toFixed(2), b.n]));
  }

  // ------------------------------------------- share bars (themes, words)
  function shareBars(elSel, rows, onClick, ariaUnit) {
    // rows: {key, name, sel, selN, all, allN, extra}
    const el = $(elSel);
    if (!rows.length) return emptyChart(elSel, "Not enough posts in the selection.");
    const W = el.clientWidth || 500;
    const rowH = 26, bh = 14, lw = Math.min(170, W * 0.34), rw = 92;
    const H = rows.length * rowH + 4;
    const max = d3.max(rows, (r) => Math.max(r.sel, r.all)) || 1;
    const x = d3.scaleLinear([0, max], [lw, W - rw]);
    const fill = css("--series");
    const svg = d3.create("svg").attr("width", W).attr("height", H);
    rows.forEach((r, i) => {
      const y0 = i * rowH + (rowH - bh) / 2;
      const g = svg.append("g");
      g.append("text").attr("class", "lbl").attr("x", lw - 8).attr("y", y0 + bh / 2).attr("dy", "0.32em").attr("text-anchor", "end").text(r.name);
      const w = x(r.sel) - lw;
      if (w > 0.5) g.append("path").attr("class", "mark").attr("d", barPath(lw, y0, w, bh, 4)).attr("fill", fill);
      if (!r.noTick) g.append("rect").attr("x", x(r.all) - 1).attr("y", y0 - 3).attr("width", 2).attr("height", bh + 6).attr("rx", 1).attr("fill", css("--ink"));
      g.append("text").attr("class", "val").attr("x", W - rw + 8).attr("y", y0 + bh / 2).attr("dy", "0.32em")
        .text(`${fmtPct(r.sel)} · ${fmtN(r.selN)}`);
      g.append("rect").attr("class", "hit").attr("x", 0).attr("y", i * rowH).attr("width", W).attr("height", rowH)
        .attr("tabindex", 0).attr("aria-label", `${r.name}: ${fmtPct(r.sel)} of selected ${ariaUnit}, ${fmtPct(r.all)} of ${r.allLabel || "all"}`)
        .on("pointermove", (ev) => showTip(ev, r.name, [
          ["Selected posts", `${fmtPct(r.sel)} (${fmtN(r.selN)})`, fill],
          [r.allLabel ? r.allLabel[0].toUpperCase() + r.allLabel.slice(1) : "All posts", `${fmtPct(r.all)} (${fmtN(r.allN)})`, css("--ink")],
        ]))
        .on("pointerleave", hideTip)
        .on("click keydown", (ev) => {
          if (ev.type === "keydown" && ev.key !== "Enter" && ev.key !== " ") return;
          ev.preventDefault();
          onClick(r.key);
        });
    });
    el.replaceChildren(svg.node());
  }

  function renderThemes() {
    const whole = filtered.length === ALL.length;
    legend("#th-legend", whole ? [["Share of all posts", css("--series")]] : [["Selected posts", css("--series")], ["All posts", css("--ink"), "tick"]]);
    if (!filtered.length) return emptyChart("#th-chart");
    const rows = THEMES.map((t) => {
      const selN = filtered.filter((p) => p.th.includes(t.id)).length;
      const allN = ALL.filter((p) => p.th.includes(t.id)).length;
      return { key: t.id, name: t.label, selN, allN, sel: selN / filtered.length, all: allN / ALL.length, noTick: whole };
    }).sort((a, b) => b.sel - a.sel);
    shareBars("#th-chart", rows, (k) => { state.theme = state.theme === k ? "" : k; update(); }, "posts");
    table("#th-table", ["Theme", "Selected posts", "Share of selection", "All posts", "Share of all"],
      rows.map((r) => [r.name, r.selN, fmtPct(r.sel), r.allN, fmtPct(r.all)]));
  }

  // --------------------------------------------------------------- words
  function tokens(p) {
    if (!p._tok) {
      const s = new Set();
      for (const w of p._lx.replace(/[’]/g, "'").match(/[a-z][a-z']{2,}/g) || []) {
        const t = w.replace(/'s$/, "").replace(/^'+|'+$/g, "");
        if (t.length > 2 && !STOP.has(t) && !DROP.has(t)) s.add(t);
      }
      p._tok = [...s];
    }
    return p._tok;
  }
  function df(posts) {
    const m = new Map();
    posts.forEach((p) => tokens(p).forEach((t) => m.set(t, (m.get(t) || 0) + 1)));
    return m;
  }
  let DF_ALL = null;
  function renderWords() {
    if (!filtered.length) { $("#w-sub").textContent = ""; return emptyChart("#w-chart"); }
    DF_ALL = DF_ALL || df(ALL);
    const whole = filtered.length >= ALL.length * 0.98;
    const sel = df(filtered);
    const nS = filtered.length, nR = ALL.length - nS;
    let rows;
    if (whole || nR < 20) {
      $("#w-sub").textContent = "The most common words across all posts. Filter to a subset to see which words set it apart from everything else.";
      rows = [...sel].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([w, c]) => ({
        key: w, name: w, selN: c, sel: c / nS, allN: DF_ALL.get(w), all: DF_ALL.get(w) / ALL.length, noTick: true,
      }));
    } else {
      $("#w-sub").textContent = "Words most over-represented in the selection compared with all other posts (weighted log-odds, Monroe et al. 2008). Bar: share of selected posts with the word. Tick: share of other posts. Click a word to search for it.";
      const a0 = 500, totAll = ALL.length;
      const scored = [];
      sel.forEach((yi, w) => {
        if (yi < 3) return;
        const all = DF_ALL.get(w) || 0, yj = all - yi;
        const a = a0 * (all / totAll) / 10 + 0.01;
        const d = Math.log((yi + a) / (nS + a0 - yi - a)) - Math.log((yj + a) / (nR + a0 - yj - a));
        const z = d / Math.sqrt(1 / (yi + a) + 1 / (yj + a));
        scored.push({ key: w, name: w, z, selN: yi, sel: yi / nS, allN: yj, all: yj / nR, allLabel: "other posts" });
      });
      rows = scored.filter((r) => r.z > 1.96).sort((a, b) => b.z - a.z).slice(0, 15);
    }
    legend("#w-legend", whole || nR < 20 ? [["Share of posts containing the word", css("--series")]] : [["Selected posts", css("--series")], ["Other posts", css("--ink"), "tick"]]);
    shareBars("#w-chart", rows, (w) => { state.q = state.q === w ? "" : w; update(); }, "posts");
    if (!whole && nR >= 20 && rows.length < 5) {
      const n = document.createElement("p");
      n.className = "note";
      n.textContent = `Only ${rows.length === 0 ? "no" : rows.length} word${rows.length === 1 ? "" : "s"} clear${rows.length === 1 ? "s" : ""} the bar for standing out: with ${fmtN(nS)} selected posts, most differences are too small to tell apart from chance.`;
      $("#w-chart").append(n);
    }
    table("#w-table", ["Word", "Selected posts", "Share", whole ? "All posts" : "Other posts", "Share", "z"],
      rows.map((r) => [r.name, r.selN, fmtPct(r.sel), r.allN, fmtPct(r.all), r.z == null ? "–" : r.z.toFixed(1)]));
  }

  // ---------------------------------------------------------------- cues
  function renderCues() {
    if (!filtered.length) return emptyChart("#cue-chart");
    const c = new Map();
    let none = 0;
    filtered.forEach((p) => {
      if (!p.cues.length) none++;
      new Set(p.cues.map((q) => q[0] + "|" + q[1])).forEach((k) => c.set(k, (c.get(k) || 0) + 1));
    });
    const all = [...c].map(([k, n]) => {
      const [id, src] = k.split("|");
      const r = RULES[id] || { label: id, role: "unclear" };
      return { k, n, role: r.role, name: `${r.label} (${SRC[src] || src})` };
    });
    // group rows under the speaker type each clue points to; top 6 clues per group
    const groups = ROLE_ORDER.map((role) => [role, all.filter((r) => r.role === role).sort((a, b) => b.n - a.n).slice(0, 6)])
      .filter(([, rs]) => rs.length);
    const chartEl = $("#cue-chart");
    const W = chartEl.clientWidth || 800;
    const rowH = 24, bh = 10, headH = 34, lw = Math.min(400, W * 0.58), rw = 48;
    const H = groups.reduce((h, [, rs]) => h + headH + rs.length * rowH, 0) + 4;
    const x = d3.scaleLinear([0, d3.max(all, (r) => r.n) || 1], [lw, W - rw]);
    const fill = css("--series");
    const svg = d3.create("svg").attr("width", W).attr("height", H);
    const clip = (s, max) => (s.length > max ? s.slice(0, max - 1) + "…" : s);
    const maxChars = Math.floor(lw / 7);
    let yy = 0;
    groups.forEach(([role, rs], gi) => {
      if (gi) svg.append("line").attr("x1", 0).attr("x2", W).attr("y1", yy + 6).attr("y2", yy + 6).attr("stroke", css("--grid"));
      svg.append("text").attr("class", "grouphead").attr("x", 0).attr("y", yy + 26).text(`Points to ${ROLE_LABEL[role]}`);
      yy += headH;
      rs.forEach((r) => {
        const y0 = yy + (rowH - bh) / 2;
        svg.append("text").attr("class", "lbl").attr("x", lw - 10).attr("y", y0 + bh / 2).attr("dy", "0.32em").attr("text-anchor", "end").text(clip(r.name, maxChars));
        svg.append("path").attr("class", "mark").attr("d", barPath(lw, y0, Math.max(1, x(r.n) - lw), bh, 3)).attr("fill", fill);
        svg.append("text").attr("class", "val").attr("x", x(r.n) + 6).attr("y", y0 + bh / 2).attr("dy", "0.32em").text(fmtN(r.n));
        svg.append("rect").attr("class", "hit").attr("x", 0).attr("y", yy).attr("width", W).attr("height", rowH)
          .on("pointermove", (ev) => showTip(ev, r.name, [["Points to", ROLE_LABEL[r.role]], ["Posts", fmtN(r.n), fill], ["Share of selection", fmtPct(r.n / filtered.length)]]))
          .on("pointerleave", hideTip);
        yy += rowH;
      });
    });
    chartEl.replaceChildren(svg.node());
    const note = document.createElement("p");
    note.className = "note";
    note.textContent = `${fmtN(none)} of ${fmtN(filtered.length)} selected posts (${fmtPct(none / filtered.length)}) matched no clue at all.` +
      (all.length > d3.sum(groups, ([, rs]) => rs.length) ? " Only the six most frequent clues per group are drawn; the table lists all of them." : "");
    chartEl.append(note);
    table("#cue-table", ["Clue (source)", "Points to", "Posts"], all.sort((a, b) => b.n - a.n).map((r) => [r.name, ROLE_LABEL[r.role], r.n]));
  }

  // ------------------------------------------------------------- donuts
  function renderDonuts() {
    legend("#d-legend", SENT.map((k) => [SENT_LABEL[k], colorOf.sentiment(k)]));
    const box = $("#d-chart");
    box.replaceChildren();
    // one ring per speaker group that exists anywhere in the dataset, so the row stays stable while filtering
    const roles = ROLE_ORDER.filter((r) => ALL.some((p) => p.role === r));
    const rows = roles.map((role) => {
      const ps = filtered.filter((p) => p.role === role);
      const c = Object.fromEntries(SENT.map((s) => [s, 0]));
      ps.forEach((p) => c[sentOf(p)]++);
      return { role, n: ps.length, c };
    });
    const size = 112, r1 = size / 2 - 2, r0 = r1 - 16;
    const arc = d3.arc().innerRadius(r0).outerRadius(r1).cornerRadius(2).padAngle(0.03);
    const pie = d3.pie().sort(null).value((d) => d[1]);
    rows.forEach((row) => {
      const cell = el("div", row.n ? "donut" : "donut off");
      const svg = d3.create("svg").attr("width", size).attr("height", size).attr("role", "img")
        .attr("aria-label", `${ROLE_LABEL[row.role]}: ${row.n} posts; ` + SENT.map((s) => `${SENT_LABEL[s]} ${row.c[s]}`).join(", "));
      const g = svg.append("g").attr("transform", `translate(${size / 2},${size / 2})`);
      if (!row.n) {
        g.append("circle").attr("r", (r0 + r1) / 2).attr("fill", "none").attr("stroke", css("--grid")).attr("stroke-width", r1 - r0);
      } else {
        const data = pie(SENT.map((s) => [s, row.c[s]]).filter((d) => d[1] > 0));
        data.forEach((d) => {
          const s = d.data[0], v = d.data[1], fill = colorOf.sentiment(s);
          const show = (ev) => showTip(ev, ROLE_LABEL[row.role], [[SENT_LABEL[s], `${fmtPct(v / row.n)} (${fmtN(v)})`, fill], ["Posts in group", fmtN(row.n)]]);
          g.append("path").attr("class", "mark").attr("d", data.length === 1 ? d3.arc().innerRadius(r0).outerRadius(r1)({ startAngle: 0, endAngle: 2 * Math.PI }) : arc(d))
            .attr("fill", fill).style("cursor", "pointer").attr("tabindex", 0)
            .attr("aria-label", `${ROLE_LABEL[row.role]}, ${SENT_LABEL[s]}: ${v} of ${row.n} posts`)
            .on("pointermove", show).on("pointerleave", hideTip)
            .on("focus", function () { const b = this.getBoundingClientRect(); show({ clientX: b.right, clientY: b.top }); })
            .on("blur", hideTip)
            .on("click keydown", (ev) => {
              if (ev.type === "keydown" && ev.key !== "Enter" && ev.key !== " ") return;
              ev.preventDefault();
              applyGroupFilter("role", row.role, s);
            });
        });
        // center: share negative, the figure most readers look for first, labeled so it isn't mistaken for a total
        g.append("text").attr("text-anchor", "middle").attr("dy", "-0.1em").style("font-family", "var(--serif)").style("font-size", "20px").style("font-weight", 600).style("fill", "var(--ink)")
          .text(fmtPct(row.c.negative / row.n));
        g.append("text").attr("text-anchor", "middle").attr("dy", "1.3em").style("font-size", "11px").text("negative");
      }
      cell.append(svg.node());
      cell.append(el("div", "name", ROLE_LABEL[row.role]));
      cell.append(el("div", "count", row.n ? `${fmtN(row.n)} post${row.n === 1 ? "" : "s"}${row.n < 20 ? " · small sample" : ""}` : "no posts in selection"));
      box.append(cell);
    });
    table("#d-table", ["Speaker group", "Posts", "Negative", "Neutral", "Positive"],
      rows.map((r) => [ROLE_LABEL[r.role], r.n, r.c.negative, r.c.neutral, r.c.positive]));
  }

  // --------------------------------------------------------------- posts
  let randOrder = null;
  function sorted() {
    const a = filtered.slice();
    const by = {
      new: (x, y) => (x.d < y.d ? 1 : x.d > y.d ? -1 : 0),
      old: (x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : 0),
      likes: (x, y) => y.lk - x.lk,
      neg: (x, y) => scoreOf(x) - scoreOf(y),
      pos: (x, y) => scoreOf(y) - scoreOf(x),
    };
    if (state.sort === "rand") {
      randOrder = randOrder || new Map(ALL.map((p) => [p.id, Math.random()]));
      return a.sort((x, y) => randOrder.get(x.id) - randOrder.get(y.id));
    }
    return a.sort(by[state.sort]);
  }

  function highlight(node, text, q) {
    if (!q) { node.textContent = text; return; }
    const lt = text.toLowerCase(), lq = q.toLowerCase();
    let i = 0, j;
    while ((j = lt.indexOf(lq, i)) !== -1) {
      node.append(text.slice(i, j));
      const m = document.createElement("mark");
      m.textContent = text.slice(j, j + q.length);
      node.append(m);
      i = j + q.length;
    }
    node.append(text.slice(i));
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function postCard(p) {
    const card = el("article", "post");
    const meta = el("div", "meta");
    const plural = (n, w) => `${fmtN(n)} ${w}${n === 1 ? "" : "s"}`;
    meta.append(el("span", null, fmtDay(p._date)), el("span", "tool", p.tools.join(" + ")));
    if (p.reply) meta.append(el("span", null, "Reply"));
    if (CTX[p.ctx]) meta.append(el("span", null, CTX[p.ctx][0].toUpperCase() + CTX[p.ctx].slice(1)));
    else if (p.quote) meta.append(el("span", null, "Quotes a post"));
    meta.append(el("span", null, `${plural(p.lk, "like")}, ${plural(p.rp, "repost")}, ${plural(p.rc, "reply").replace("replys", "replies")}`));
    const an = AUTHOR_N.get(p.a);
    if (an > 1) meta.append(el("span", null, `Author has ${an} posts here`));

    const text = el("div", "text");
    if (p.x) highlight(text, p.x, state.q);
    else text.append(el("em", null, "(no text of its own)"));

    const ann = el("div", "ann");
    const role = el("span");
    role.append("Speaker: ", el("b", null, ROLE_LABEL[p.role]));
    const conf = { high: "high confidence", low: "low confidence", mixed: "mixed signals" }[p.rconf];
    if (conf) role.append(` (${conf})`);

    const sv = scoreOf(p), sl = sentOf(p);
    const sent = el("span");
    const ssw = el("span", "sw"); ssw.style.background = colorOf.sentiment(sl);
    const bar = el("span", "scorebar");
    const dot = el("i"); dot.style.left = ((sv + 1) / 2) * 100 + "%"; dot.style.background = colorOf.sentiment(sl);
    bar.append(dot);
    sent.append("Sentiment: ", ssw, el("b", null, SENT_LABEL[sl]), " " + fmtS(sv), bar);
    ann.append(role, sent);
    if (p.th.length) {
      const th = el("span");
      th.append("Themes: ", p.th.map((t) => THEME_LABEL[t] || t).join(", "));
      ann.append(th);
    }

    const why = document.createElement("details");
    why.append(el("summary", null, "Why these labels?"));
    const box = el("div", "why");
    box.append(el("p", null, "Speaker clues"));
    const ul = document.createElement("ul");
    if (!p.cues.length) ul.append(el("li", null, "No context clues matched, so the speaker is unclear."));
    p.cues.forEach(([id, src, match]) => {
      const r = RULES[id] || { label: id, role: "unclear" };
      const li = el("li");
      li.append(`${r.label}, from ${SRC[src] || src}`);
      if (match && src !== "b") li.append(` (“${match}”)`);
      li.append(` → ${ROLE_LABEL[r.role]}`);
      ul.append(li);
    });
    box.append(ul, el("p", null, "Sentiment words"));
    const ul2 = document.createElement("ul");
    if (!p.sw.length) ul2.append(el("li", null, "No words from VADER's lexicon, so the score is 0."));
    else ul2.append(el("li", null, p.sw.map(([w, v]) => `${w} (${v > 0 ? "+" : ""}${v})`).join(", ")));
    box.append(ul2);
    why.append(box);

    card.append(meta, text, ann, why);
    return card;
  }

  function renderPosts() {
    const list = $("#p-list"), more = $("#p-more");
    list.replaceChildren(); more.replaceChildren();
    if (!filtered.length) { list.append(el("div", "empty", "No posts match these filters. Remove one using the chips in the bar above.")); return; }
    const s = sorted();
    s.slice(0, state.shown).forEach((p) => list.append(postCard(p)));
    if (s.length > state.shown) {
      const b = el("button", null, `Show 20 more (${fmtN(s.length - state.shown)} remaining)`);
      b.type = "button";
      b.addEventListener("click", () => { state.shown += 20; renderPosts(); });
      more.append(b);
    }
  }
})();
