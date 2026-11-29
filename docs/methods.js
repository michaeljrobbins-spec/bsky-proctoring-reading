(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const fmt = (n) => (n == null ? "–" : Number(n).toLocaleString("en-US"));

  function table(sel, headers, rows, codeCols = []) {
    const t = document.createElement("table");
    const hr = document.createElement("tr");
    headers.forEach((h) => { const th = document.createElement("th"); th.textContent = h; hr.append(th); });
    const thead = document.createElement("thead"); thead.append(hr);
    const tb = document.createElement("tbody");
    rows.forEach((r) => {
      const tr = document.createElement("tr");
      r.forEach((v, i) => {
        const td = document.createElement("td");
        if (codeCols.includes(i)) { const c = document.createElement("code"); c.textContent = v; td.append(c); }
        else td.textContent = v;
        tr.append(td);
      });
      tb.append(tr);
    });
    t.append(thead, tb);
    $(sel).replaceChildren(t);
  }

  fetch("data/meta.json").then((r) => { if (!r.ok) throw 0; return r.json(); }).then((m) => {
    m.queries.forEach((q) => { const li = document.createElement("li"); const c = document.createElement("code"); c.textContent = q; li.append(c); $("#queries").append(li); });
    $("#window").textContent = `Window: ${m.window.start} to ${m.window.end} (UTC), by post creation date.`;
    table("#tools", ["Tool", "Pattern (case-insensitive regular expression)"], Object.entries(m.tools), [1]);
    const c = m.counts;
    const rows = [
      ["Search results returned (all queries, with duplicates)", fmt(c.search_hits)],
      ["Unique posts", fmt(c.unique_posts)],
      ...Object.entries(c.excluded || {}).map(([k, v]) => ["Excluded: " + k, fmt(v)]),
      ["Published posts", fmt(c.kept)],
      ["Distinct authors", fmt(c.unique_authors)],
    ];
    table("#counts", ["Step", "Posts"], rows);
    $("#mask").textContent = m.sentiment.topic_mask_words.join(", ");
    const th = m.roles.thresholds;
    $("#ow").textContent = th.other_post_weight;
    $("#min").textContent = th.min_score;
    $("#margin").textContent = th.min_margin;
    $("#high").textContent = th.high_score;
    const L = m.roles.labels;
    table("#rules", ["Points to", "Source", "Weight", "Clue", "Pattern"],
      m.roles.rules.map((r) => [L[r.role] || r.role, r.source, r.weight, r.label, r.pattern]), [4]);
    table("#themes", ["Theme", "Pattern"], m.themes.map((t) => [t.label, t.pattern]), [1]);

    const v = m.validation, vd = $("#validation");
    if (!v) {
      vd.textContent = "No hand-labeled sample yet. Run the workflow with “validation sample” ticked, fill in the human_role column of validation/sample_to_label.csv, and save it as validation/labeled.csv. The next run will report agreement here.";
    } else if (v.error) {
      vd.textContent = v.error;
    } else {
      const p = document.createElement("p");
      p.textContent = `${fmt(v.n)} hand-labeled posts; classifier and human agreed on ${Math.round(v.agreement * 100)}%. ${v.note}` +
        (v.rules_versions.includes(v.current_rules_version) ? "" : " Note: the rules have changed since this sample was labeled.");
      vd.append(p);
      const d = document.createElement("div"); d.className = "tablewrap"; d.id = "vt1"; vd.append(d);
      table("#vt1", ["Predicted speaker", "Labeled posts", "Human agreed", "Agreement"],
        Object.entries(v.by_predicted_role).map(([k, o]) => [L[k] || k, o.n, o.agree, Math.round((o.agree / o.n) * 100) + "%"]));
      const d2 = document.createElement("div"); d2.className = "tablewrap"; d2.id = "vt2"; vd.append(d2);
      table("#vt2", ["Clues used", "Labeled posts", "Human agreed"],
        Object.entries(v.by_clue_source).map(([k, o]) => [k, o.n, o.agree]));
    }
    $("#gen").textContent = `Dataset generated ${m.generated_at}.`;
  }).catch(() => {
    $("#gen").textContent = "No dataset published yet; live tables will appear after the first workflow run.";
  });
})();
