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
  const STOP = new Set(("the and for that this with you your are was but not have has had just they them their what when where who why how all any can could would should will about from into out over than then there these those its it's i'm im i've ive i'd don't dont didn't doesn't isn't can't cant won't wasn't aren't our ours we us my me mine she her he him his hers one get got getting gets make makes made like also even still really very much more most some such only own same too here now again ever every because being been were did does doing done going gone want wants use used using uses take took takes taking yes yeah lol well thing things way ways something anything nothing people person time times day days year years let lets know think see say said says new via amp just").split(" "));
  const DROP = new Set(["honorlock", "proctorio", "respondus", "lockdown", "browser", "honor", "lock", "monitor", "user", "link", "name", "email", "phone"]);

  let ALL = [], META = null, ROLE_LABEL = {}, RULES = {}, THEMES = [], THEME_LABEL = {};
  let WEEKS = [], W_START, W_END, AUTHOR_N = new Map();
  let filtered = [], undated = [];

  const state = {
    range: null, tools: new Set(), roles: new Set(), sents: new Set(),
    conf: "all", theme: "", q: "", score: "s",
    color: "sentiment", tlMode: "count", groupBy: "role", sort: "new", shown: 20,
  };

  const colorOf = {
    sentiment: (k) => css({ negative: "--neg", neutral: "--neu", positive: "--pos" }[k]),
    role: (k) => css("--r-" + k),
    tool: (k) => css("--t-" + k.toLowerCase()),
  };
  const keysOf = {
    sentiment: () => SENT,
    role: () => ROLE_ORDER,
    tool: () => [...TOOL_ORDER, "Multiple"],
  };
  const labelOf = {
    sentiment: (k) => SENT_LABEL[k],
    role: (k) => ROLE_LABEL[k] || k,
    tool: (k) => (k === "Multiple" ? "More than one tool" : k),
  };
  const sentOf = (p) => (state.score === "s2" ? p._l2 : p._l1);
  const scoreOf = (p) => p[state.score];
  const toolKey = (p) => (p.tools.length > 1 ? "Multiple" : p.tools[0]);
  const keyOf = { sentiment: sentOf, role: (p) => p.role, tool: toolKey };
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
    WEEKS = d3.utcMonday.range(d3.utcMonday.floor(W_START), d3.utcDay.offset(W_END, 1));

    posts.forEach((p) => {
      p._date = parseDay(p.d);
      p._week = +d3.utcMonday.floor(p._date);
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
      ["Window", `${fmtDay(W_START)} – ${fmtDay(W_END)}`],
      ["Collected", fmtDay(new Date(META.generated_at))],
      ["Excluded during cleaning", fmtN(excl)],
    ];
    const el = $("#facts");
    items.forEach(([k, v]) => {
      const s = document.createElement("span");
      s.append(k + ": ");
      const b = document.createElement("b");
      b.textContent = v;
      s.append(b);
      el.append(s);
    });
    $("#foot").textContent = `Dataset generated ${META.generated_at}. Speaker, sentiment and theme labels are automated guesses; see Methods for how each is produced and where it goes wrong.`;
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
      chip(d, `${fmtDay(parseDay(state.range[0]))} – ${fmtDay(parseDay(state.range[1]))} ✕`, true, () => { state.range = null; update(); });
    }
    const t = $("#f-tool"); t.replaceChildren();
    TOOL_ORDER.forEach((k) => chip(t, k, state.tools.has(k), () => { toggle(state.tools, k); update(); }, colorOf.tool(k)));
    const r = $("#f-role"); r.replaceChildren();
    ROLE_ORDER.forEach((k) => chip(r, ROLE_LABEL[k], state.roles.has(k), () => { toggle(state.roles, k); update(); }, colorOf.role(k)));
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
    el.append("Showing ", b1, ` of ${fmtN(ALL.length)} posts, from `, b2, " distinct authors.");
    if (state.score === "s2") el.append(" Sentiment uses the topic-masked score.");
  }

  function seg(container, opts, current, onPick) {
    const el = $(container);
    el.replaceChildren();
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
      seg("#tl-color", [["sentiment", "Sentiment"], ["role", "Speaker"], ["tool", "Tool"]], state.color, (v) => { state.color = v; draw(); renderTimeline(); });
      seg("#tl-mode", [["count", "Count"], ["share", "Share"]], state.tlMode, (v) => { state.tlMode = v; draw(); renderTimeline(); });
      seg("#g-by", [["role", "Speaker"], ["tool", "Tool"], ["theme", "Theme"]], state.groupBy, (v) => { state.groupBy = v; draw(); renderGroups(); });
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
    e.textContent = msg || "No posts match the current filters.";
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
    renderCues();
  }

  // ------------------------------------------------------------ timeline
  function renderTimeline() {
    const el = $("#tl-chart");
    const keys = keysOf[state.color]();
    const color = (k) => colorOf[state.color](k);
    const kf = keyOf[state.color];
    const byWeek = new Map(WEEKS.map((w) => [+w, Object.fromEntries(keys.map((k) => [k, 0]))]));
    undated.forEach((p) => { const r = byWeek.get(p._week); if (r) r[kf(p)]++; });
    const totals = new Map([...byWeek].map(([w, r]) => [w, d3.sum(keys, (k) => r[k])]));
    const share = state.tlMode === "share";
    const present = keys.filter((k) => d3.some(byWeek.values(), (r) => r[k] > 0));
    legend("#tl-legend", present.map((k) => [labelOf[state.color](k), color(k)]));

    const W = el.clientWidth || 800, H = 240, m = { t: 10, r: 8, b: 26, l: 44 };
    const n = WEEKS.length, step = (W - m.l - m.r) / n;
    const bw = Math.max(1, Math.min(24, step * 0.78)), off = (step - bw) / 2;
    const xi = (i) => m.l + i * step;
    const maxV = share ? 1 : d3.max(totals.values()) || 1;
    const y = d3.scaleLinear([0, maxV], [H - m.b, m.t]).nice();
    const xt = d3.scaleUtc([WEEKS[0], d3.utcDay.offset(WEEKS[n - 1], 7)], [m.l, W - m.r]);

    const svg = d3.create("svg").attr("width", W).attr("height", H).attr("role", "img")
      .attr("aria-label", "Weekly post counts, stacked by " + state.color);
    svg.append("g").attr("class", "grid").selectAll("line").data(y.ticks(4)).join("line")
      .attr("x1", m.l).attr("x2", W - m.r).attr("y1", (d) => y(d)).attr("y2", (d) => y(d));
    svg.append("g").attr("transform", `translate(${m.l - 6},0)`).selectAll("text").data(y.ticks(4)).join("text")
      .attr("y", (d) => y(d)).attr("dy", "0.32em").attr("text-anchor", "end")
      .text((d) => (share ? fmtPct(d) : d3.format("~s")(d)));
    const ax = svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.b})`)
      .call(d3.axisBottom(xt).ticks(d3.utcMonth.every(W < 560 ? 2 : 1)).tickSize(4)
        .tickFormat((d) => (d.getUTCMonth() === 0 ? d3.utcFormat("%b %Y")(d) : d3.utcFormat("%b")(d))));
    ax.select(".domain").attr("stroke", css("--axis"));

    const inRange = (w) => !state.range || (dayStr(d3.utcDay.offset(w, 6)) >= state.range[0] && dayStr(w) <= state.range[1]);
    const g = svg.append("g");
    WEEKS.forEach((w, i) => {
      const r = byWeek.get(+w), tot = totals.get(+w);
      if (!tot) return;
      let acc = 0;
      const segs = keys.filter((k) => r[k] > 0);
      const col = g.append("g").attr("class", inRange(w) ? null : "dim");
      segs.forEach((k, j) => {
        const v = share ? r[k] / tot : r[k];
        const y0 = y(acc), y1 = y(acc + v);
        acc += v;
        let top = y1, bot = y0 - (j > 0 ? 2 : 0);
        const h = bot - top;
        if (h <= 0.5) return;
        const x = xi(i) + off;
        if (j === segs.length - 1) col.append("path").attr("d", colPath(x, top, bw, h, 4)).attr("fill", color(k));
        else col.append("rect").attr("x", x).attr("y", top).attr("width", bw).attr("height", h).attr("fill", color(k));
      });
    });

    const hover = svg.append("rect").attr("fill", css("--wash")).attr("y", m.t).attr("height", H - m.b - m.t)
      .attr("width", step).attr("visibility", "hidden").attr("pointer-events", "none");
    g.lower(); svg.select(".grid").lower();

    const brush = d3.brushX().extent([[m.l, m.t], [W - m.r, H - m.b]])
      .on("end", (ev) => {
        if (!ev.sourceEvent) return;
        if (!ev.selection) { if (state.range) { state.range = null; update(); } return; }
        const [a, b] = ev.selection;
        const i0 = Math.max(0, Math.floor((a - m.l) / step));
        const i1 = Math.min(n - 1, Math.max(i0, Math.ceil((b - m.l) / step) - 1));
        const s = d3.max([WEEKS[i0], W_START]), e = d3.min([d3.utcDay.offset(WEEKS[i1], 6), W_END]);
        state.range = [dayStr(s), dayStr(e)];
        update();
      });
    const bg = svg.append("g").attr("class", "brush").call(brush);
    if (state.range) {
      const a = xt(parseDay(state.range[0])), b = xt(d3.utcDay.offset(parseDay(state.range[1]), 1));
      bg.call(brush.move, [Math.max(m.l, a), Math.min(W - m.r, b)]);
    }
    svg.on("pointermove", (ev) => {
      const [mx] = d3.pointer(ev);
      const i = Math.floor((mx - m.l) / step);
      if (i < 0 || i >= n) { hover.attr("visibility", "hidden"); return hideTip(); }
      const w = WEEKS[i], r = byWeek.get(+w), tot = totals.get(+w);
      hover.attr("x", xi(i)).attr("visibility", "visible");
      const rows = keys.filter((k) => r[k] > 0).reverse()
        .map((k) => [labelOf[state.color](k), share ? `${fmtPct(r[k] / tot)} (${r[k]})` : fmtN(r[k]), color(k)]);
      rows.push(["Total", fmtN(tot)]);
      showTip(ev, `Week of ${fmtWeek(w)}, ${w.getUTCFullYear()}`, rows);
    }).on("pointerleave", () => { hover.attr("visibility", "hidden"); hideTip(); });

    el.replaceChildren(svg.node());
    table("#tl-table", ["Week starting", ...present.map(labelOf[state.color]), "Total"],
      WEEKS.filter((w) => totals.get(+w)).map((w) => [dayStr(w), ...present.map((k) => byWeek.get(+w)[k]), totals.get(+w)]));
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

    const el = $("#g-chart");
    const W = el.clientWidth || 500;
    const rowH = 30, bh = 20;
    const lw = Math.min(170, W * 0.36), rw = 64;
    const H = groups.length * rowH + 4;
    const x = d3.scaleLinear([0, 1], [lw, W - rw]);
    const svg = d3.create("svg").attr("width", W).attr("height", H);
    groups.forEach((gp, i) => {
      const y0 = i * rowH + (rowH - bh) / 2;
      const g = svg.append("g");
      g.append("text").attr("class", "lbl").attr("x", lw - 8).attr("y", y0 + bh / 2).attr("dy", "0.32em")
        .attr("text-anchor", "end").text(gp.name);
      g.append("text").attr("class", "val").attr("x", W - rw + 8).attr("y", y0 + bh / 2).attr("dy", "0.32em")
        .text(gp.n ? "n = " + fmtN(gp.n) : "no posts");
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
    table("#g-table", ["Group", "Posts", "Negative", "Neutral", "Positive", "Mean score"],
      groups.map((g) => [g.name, g.n, g.c.negative, g.c.neutral, g.c.positive, g.mean == null ? "–" : g.mean.toFixed(3)]));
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
      g.append("rect").attr("x", x(r.all) - 1).attr("y", y0 - 3).attr("width", 2).attr("height", bh + 6).attr("rx", 1).attr("fill", css("--ink"));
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
    legend("#th-legend", [["Selected posts", css("--series")], ["All posts", css("--ink"), "tick"]]);
    if (!filtered.length) return emptyChart("#th-chart");
    const rows = THEMES.map((t) => {
      const selN = filtered.filter((p) => p.th.includes(t.id)).length;
      const allN = ALL.filter((p) => p.th.includes(t.id)).length;
      return { key: t.id, name: t.label, selN, allN, sel: selN / filtered.length, all: allN / ALL.length };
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
        key: w, name: w, selN: c, sel: c / nS, allN: DF_ALL.get(w), all: DF_ALL.get(w) / ALL.length,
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
    legend("#w-legend", [["Selected posts", css("--series")], [whole || nR < 20 ? "All posts" : "Other posts", css("--ink"), "tick"]]);
    shareBars("#w-chart", rows, (w) => { state.q = state.q === w ? "" : w; update(); }, "posts");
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
    const rows = [...c].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([k, n]) => {
      const [id, src] = k.split("|");
      const r = RULES[id] || { label: id, role: "unclear" };
      return { k, n, role: r.role, name: `${r.label} (${SRC[src] || src})` };
    });
    legend("#cue-legend", ROLE_ORDER.filter((k) => rows.some((r) => r.role === k)).map((k) => [ROLE_LABEL[k], colorOf.role(k)]));
    const el = $("#cue-chart");
    const W = el.clientWidth || 800;
    const rowH = 24, bh = 12, lw = Math.min(380, W * 0.55), rw = 70;
    const H = rows.length * rowH + 4;
    const x = d3.scaleLinear([0, d3.max(rows, (r) => r.n) || 1], [lw, W - rw]);
    const svg = d3.create("svg").attr("width", W).attr("height", H);
    const clip = (s, max) => (s.length > max ? s.slice(0, max - 1) + "…" : s);
    const maxChars = Math.floor(lw / 6.4);
    rows.forEach((r, i) => {
      const y0 = i * rowH + (rowH - bh) / 2;
      svg.append("text").attr("class", "lbl").attr("x", lw - 8).attr("y", y0 + bh / 2).attr("dy", "0.32em").attr("text-anchor", "end").text(clip(r.name, maxChars));
      svg.append("path").attr("class", "mark").attr("d", barPath(lw, y0, Math.max(1, x(r.n) - lw), bh, 4)).attr("fill", colorOf.role(r.role));
      svg.append("text").attr("class", "val").attr("x", x(r.n) + 6).attr("y", y0 + bh / 2).attr("dy", "0.32em").text(fmtN(r.n));
      svg.append("rect").attr("class", "hit").attr("x", 0).attr("y", i * rowH).attr("width", W).attr("height", rowH)
        .on("pointermove", (ev) => showTip(ev, r.name, [["Points to", ROLE_LABEL[r.role], colorOf.role(r.role)], ["Posts", fmtN(r.n)], ["Share of selection", fmtPct(r.n / filtered.length)]]))
        .on("pointerleave", hideTip);
    });
    el.replaceChildren(svg.node());
    const note = document.createElement("p");
    note.className = "note";
    note.textContent = `${fmtN(none)} of ${fmtN(filtered.length)} selected posts (${fmtPct(none / filtered.length)}) triggered no clue at all.`;
    el.append(note);
    table("#cue-table", ["Clue (source)", "Points to", "Posts"], [...c].sort((a, b) => b[1] - a[1]).map(([k, n]) => {
      const [id, src] = k.split("|");
      const r = RULES[id] || { label: id, role: "unclear" };
      return [`${r.label} (${SRC[src] || src})`, ROLE_LABEL[r.role], n];
    }));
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
    meta.append(el("span", null, fmtDay(p._date)), el("span", null, p.tools.join(" + ")));
    if (p.reply) meta.append(el("span", null, "reply"));
    if (CTX[p.ctx]) meta.append(el("span", null, CTX[p.ctx]));
    else if (p.quote) meta.append(el("span", null, "quotes a post"));
    meta.append(el("span", null, `♥ ${p.lk} · ↻ ${p.rp} · 💬 ${p.rc}`));
    const an = AUTHOR_N.get(p.a);
    if (an > 1) meta.append(el("span", null, `author has ${an} posts in this dataset`));
    const text = el("div", "text");
    if (p.x) highlight(text, p.x, state.q);
    else text.append(el("em", null, "(no text of its own)"));

    const ann = el("div", "ann");
    const role = el("span", "tag");
    const sw = el("span", "sw"); sw.style.background = colorOf.role(p.role);
    role.append(sw, ROLE_LABEL[p.role] + (p.rconf === "high" ? " · high confidence" : p.rconf === "low" ? " · low confidence" : p.rconf === "mixed" ? " · mixed signals" : ""));
    const why = document.createElement("details");
    why.append(el("summary", null, "why?"));
    const ul = document.createElement("ul");
    if (!p.cues.length) ul.append(el("li", null, "No context clues matched."));
    p.cues.forEach(([id, src, match]) => {
      const r = RULES[id] || { label: id, role: "unclear" };
      const li = el("li");
      li.append(`${r.label} — from ${SRC[src] || src}`);
      if (match && src !== "b") li.append(` (“${match}”)`);
      li.append(` → ${ROLE_LABEL[r.role]}`);
      ul.append(li);
    });
    why.append(ul);

    const sv = scoreOf(p), sl = sentOf(p);
    const sent = el("span");
    const bar = el("span", "scorebar");
    const dot = el("i"); dot.style.left = ((sv + 1) / 2) * 100 + "%"; dot.style.background = colorOf.sentiment(sl);
    bar.append(dot);
    sent.append(`${SENT_LABEL[sl]} ${fmtS(sv)} `, bar);
    if (p.sw.length) sent.append("  words: " + p.sw.map(([w, v]) => `${w} (${v > 0 ? "+" : ""}${v})`).join(", "));

    ann.append(role, why, sent);
    p.th.forEach((t) => ann.append(el("span", "tag", THEME_LABEL[t] || t)));
    card.append(meta, text, ann);
    return card;
  }

  function renderPosts() {
    const list = $("#p-list"), more = $("#p-more");
    list.replaceChildren(); more.replaceChildren();
    if (!filtered.length) { list.append(el("div", "empty", "No posts match the current filters.")); return; }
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
