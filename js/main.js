// Renders the homepage from data/content.json (edited via admin.html).
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const NEWS_SHOWN = 8;

fetch("data/content.json?v=" + Date.now())
  .then((r) => r.json())
  .then(render)
  .catch((e) => { document.querySelector("main").insertAdjacentHTML("afterbegin", `<p style="color:#b42318">Could not load data/content.json: ${esc(e.message)}</p>`); });

function paragraphs(html) {
  return String(html || "").split(/\n\s*\n/).map((p) => `<p>${p}</p>`).join("");
}

function render(d) {
  const p = d.profile || {};
  document.title = p.name || document.title;
  $("nav-name").textContent = p.name || "Home";
  $("name").textContent = p.name || "";
  $("subtitle").textContent = [p.title, p.affiliation].filter(Boolean).join(" · ");
  $("bio").innerHTML = paragraphs(p.bio);
  if (p.photo) $("photo").src = p.photo; else $("photo").parentElement.remove();

  const links = [...(p.links || [])];
  if (p.email) links.unshift({ label: "Email", url: "mailto:" + p.email });
  $("links").innerHTML = links.map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join('<span class="sep">/</span>');
  $("interests").innerHTML = (p.interests || []).map((t) => `<span>${esc(t)}</span>`).join("");
  const scholar = (p.links || []).find((l) => /scholar/i.test(l.label));
  if (scholar) $("scholar-link").href = scholar.url;

  // News (newest first)
  const news = [...(d.news || [])].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const recent = Date.now() - 1000 * 60 * 60 * 24 * 60;
  const newsHTML = (n) => `<li><span class="date">${esc(n.date)}</span><span>${n.text}${Date.parse(n.date) > recent ? '<span class="new">NEW</span>' : ""}</span></li>`;
  const drawNews = (all) => { $("news-list").innerHTML = (all ? news : news.slice(0, NEWS_SHOWN)).map(newsHTML).join(""); };
  drawNews(false);
  if (news.length > NEWS_SHOWN) {
    const btn = $("news-more"); btn.hidden = false;
    btn.onclick = () => { const all = btn.dataset.all !== "1"; drawNews(all); btn.dataset.all = all ? "1" : "0"; btn.textContent = all ? "Show less" : "Show all news"; };
  }

  // Publications
  const me = (p.name || "").split(" ").slice(0, 2).join(" ");
  const aliases = [...new Set([p.name, me, ...(p.aliases || [])].filter(Boolean))].sort((a, b) => b.length - a.length);
  const meRe = new RegExp("(" + aliases.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")", "g");
  const st = p.scholar_stats;
  if (st) $("scholar-stats").innerHTML =
    `<span><b>${st.citations}</b> citations</span><span>h-index <b>${st.h_index}</b></span><span>i10-index <b>${st.i10_index}</b></span>` +
    (d.scholar?.last_sync ? `<small>Auto-synced from Google Scholar · ${esc(d.scholar.last_sync)}</small>` : "");
  const linksOf = (x) => [...(x.links || []).filter((l) => l.url), ...(x.scholar_url ? [{ label: "Scholar", url: x.scholar_url }] : [])];
  const pubs = [...(d.publications || [])].sort((a, b) => (b.year || 0) - (a.year || 0));
  const pubHTML = (x) => {
    const links = linksOf(x);
    const showShort = x.short && !(x.venue || "").includes(`(${x.short})`);
    return `
    <div class="pub${x.selected ? " hl" : ""}">
      <div class="thumb">${/\.(png|jpe?g|gif|webp|svg)(\?.*)?$/i.test(x.image || "") ? `<img src="${esc(x.image)}" alt="" loading="lazy" onerror="this.outerHTML='<span class=badge>${esc(x.short || "")}</span>'">` : `<span class="badge">${esc(x.short || "")}</span>`}</div>
      <div>
        <div class="title">${links[0] ? `<a href="${esc(links[0].url)}" target="_blank" rel="noopener">${esc(x.title)}</a>` : esc(x.title)}</div>
        <div class="authors">${esc(x.authors).replace(meRe, "<b>$1</b>")}</div>
        <div class="venue">${esc(x.venue)}${showShort ? ` (<b>${esc(x.short)}</b>)` : ""}${x.year ? ", " + esc(x.year) : ""}${x.note ? `<span class="note">${esc(x.note)}</span>` : ""}</div>
        <div class="plinks">${x.citations ? `<span class="cites">Cited by ${esc(x.citations)}</span>` : ""}${links.map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">[${esc(l.label)}]</a>`).join("")}</div>
      </div>
    </div>`;
  };
  const drawPubs = (f) => {
    let list = pubs;
    if (f === "selected") list = pubs.filter((x) => x.selected);
    if (f === "first") list = pubs.filter((x) => aliases.some((a) => (x.authors || "").trim().startsWith(a)));
    $("pub-list").innerHTML = list.map(pubHTML).join("") || '<p class="muted">No publications.</p>';
  };
  document.querySelectorAll(".filters button").forEach((b) => b.onclick = () => {
    document.querySelectorAll(".filters button").forEach((o) => o.classList.toggle("on", o === b));
    drawPubs(b.dataset.f);
  });
  drawPubs(pubs.some((x) => x.selected) ? "selected" : "all");
  if (!pubs.some((x) => x.selected)) document.querySelector('.filters [data-f="selected"]').remove();

  $("project-list").innerHTML = (d.projects || []).map((x) =>
    `<li><span class="yr">${esc(x.period)}</span> — <b>${esc(x.title)}</b>${x.role ? `<span class="role">${esc(x.role)}</span>` : ""}<br><span class="muted">${esc(x.funder)}</span></li>`).join("");

  $("exp-list").innerHTML = (d.experience || []).map((x) =>
    `<li><span class="period">${esc(x.period)}</span><span class="what"><b>${esc(x.role)}</b>${esc(x.org)}</span></li>`).join("");
  $("edu-list").innerHTML = (d.education || []).map((x) =>
    `<li><span class="period">${esc(x.period)}</span><span class="what"><b>${esc(x.degree)}</b>${esc(x.org)}${x.detail ? `<div class="detail">${esc(x.detail)}</div>` : ""}</span></li>`).join("");

  $("award-list").innerHTML = (d.awards || []).map((x) => `<li><span class="yr">${esc(x.year)}</span> — ${esc(x.text)}</li>`).join("");
  $("service-list").innerHTML = (d.service || []).map((x) => `<li><b>${esc(x.category)}:</b> ${esc(x.text)}</li>`).join("");

  // Hide empty sections
  [["projects", d.projects], ["awards", d.awards], ["service", d.service], ["news", d.news]].forEach(([id, arr]) => {
    if (!arr || !arr.length) { $(id).hidden = true; document.querySelector(`.navlinks a[href="#${id}"]`)?.remove(); }
  });

  $("footer-text").textContent = `© ${new Date().getFullYear()} ${p.name || ""}.` + (d.updated ? ` Last updated ${d.updated}.` : "");
}
