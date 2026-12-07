// Dashboard: edits data/content.json and publishes it to GitHub through the REST API.
const DATA_PATH = "data/content.json";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const today = () => new Date().toISOString().slice(0, 10);

// ---------- schema ----------
const LINKS = { key: "links", label: "Links", type: "links", wide: true };
const SECTIONS = {
  profile: { label: "Profile", single: true, fields: [
    { key: "name", label: "Full name" }, { key: "title", label: "Position" },
    { key: "affiliation", label: "Affiliation", wide: true }, { key: "email", label: "Email" },
    { key: "photo", label: "Photo", type: "image" },
    { key: "bio", label: "Bio (blank line = new paragraph; <b>, <i>, <a> allowed)", type: "textarea", wide: true, tall: true },
    { key: "interests", label: "Research interests (comma-separated)", type: "csv", wide: true },
    { key: "aliases", label: "Your name as written in author lists (comma-separated; used for bolding and Scholar matching)", type: "csv", wide: true },
    LINKS ] },
  news: { label: "News", addTop: true, sortBy: "date", summary: (x) => `${x.date || ""} — ${strip(x.text).slice(0, 80)}`,
    blank: () => ({ id: newId(), date: today(), text: "" }),
    blankPaper: () => ({ id: newId(), date: today(), text: "", autotext: true,
      paper: { title: "", authors: "", venue: "", short: "", year: new Date().getFullYear(), url: "" } }),
    fields: [
      { key: "date", label: "Date", type: "date" },
      { key: "paper", label: "Paper (also listed under Publications)", type: "paper", wide: true },
      { key: "text", label: "Text (HTML allowed, e.g. <b>TIP</b>, <a href=\"…\">link</a>)", type: "textarea", wide: true, preview: true } ] },
  publications: { label: "Publications", addTop: true, summary: (x) => `${x.year || ""} · ${x.short || ""} — ${x.title || "(untitled)"}`,
    blank: () => ({ title: "", authors: "", venue: "", short: "", year: new Date().getFullYear(), note: "", image: "", selected: false, links: [] }),
    fields: [
      { key: "title", label: "Title", wide: true }, { key: "authors", label: "Authors (comma-separated)", wide: true },
      { key: "venue", label: "Venue (full)", wide: true }, { key: "short", label: "Venue short (e.g. TIP)" },
      { key: "year", label: "Year", type: "number" }, { key: "note", label: "Note (IF, Oral, Accepted…)" },
      { key: "selected", label: "Highlight as selected", type: "check" },
      { key: "citations", label: "Citations (auto from Scholar)", type: "number" }, { key: "scholar_url", label: "Scholar page (auto)" },
      { key: "image", label: "Thumbnail", type: "image", wide: true }, LINKS ] },
  projects: { label: "Grants / Projects", summary: (x) => x.title, blank: () => ({ period: "", title: "", funder: "", role: "PI" }),
    fields: [{ key: "period", label: "Period" }, { key: "role", label: "Role" }, { key: "title", label: "Title", wide: true }, { key: "funder", label: "Funder / grant no.", wide: true }] },
  experience: { label: "Experience", summary: (x) => `${x.role} — ${x.org}`, blank: () => ({ period: "", role: "", org: "" }),
    fields: [{ key: "period", label: "Period" }, { key: "role", label: "Role" }, { key: "org", label: "Organization", wide: true }] },
  education: { label: "Education", summary: (x) => x.degree, blank: () => ({ period: "", degree: "", org: "", detail: "" }),
    fields: [{ key: "period", label: "Period" }, { key: "degree", label: "Degree" }, { key: "org", label: "Institution", wide: true }, { key: "detail", label: "Detail", wide: true }] },
  awards: { label: "Awards", summary: (x) => `${x.year} — ${x.text}`, blank: () => ({ year: "", text: "" }),
    fields: [{ key: "year", label: "Year" }, { key: "text", label: "Award", wide: true }] },
  service: { label: "Service", summary: (x) => x.category, blank: () => ({ category: "", text: "" }),
    fields: [{ key: "category", label: "Category" }, { key: "text", label: "Details", wide: true }] },
};
const strip = (h) => String(h || "").replace(/<[^>]*>/g, "");

// ---------- state ----------
// `base` = the content as last loaded from / published to GitHub. Edits are merged against it,
// so changes made elsewhere meanwhile (e.g. the Scholar sync) are kept instead of overwritten.
let data = null, base = null, sha = null, connError = "", dirty = false, current = "news", filter = "";
const clone = (x) => JSON.parse(JSON.stringify(x));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const normT = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// ---------- 3-way merge (base → local edits, base → remote changes) ----------
const ID = { publications: (x) => normT(x.title), news: (x) => x.id || x.date + "|" + normT(strip(x.text)) };
const idOf = (k, x) => (ID[k] || JSON.stringify)(x);
function mergeObj(b, l, r) {
  const out = {};
  for (const key of new Set([...Object.keys(r || {}), ...Object.keys(l || {})])) {
    if (!(key in (l || {}))) out[key] = r[key];
    else if (!(key in (r || {}))) out[key] = l[key];
    else if (b && same(l[key], b[key])) out[key] = r[key];   // not edited here → take GitHub's
    else out[key] = l[key];
  }
  return out;
}
function mergeList(k, b, l, r) {
  const map = (arr) => new Map((arr || []).map((x) => [idOf(k, x), x]));
  const B = b ? map(b) : null, L = map(l), R = map(r), out = [];
  for (const x of l) {
    const id = idOf(k, x), bx = B?.get(id), rx = R.get(id);
    if (B && bx && !rx && same(bx, x)) continue;              // deleted on GitHub, untouched here
    out.push(rx && typeof x === "object" ? mergeObj(bx || null, x, rx) : x);
  }
  for (const rx of r) { const id = idOf(k, rx); if (!L.has(id) && !(B && B.has(id))) out.push(rx); }  // added on GitHub
  return out;
}
function mergeData(b, l, r) {
  const out = {};
  for (const key of new Set([...Object.keys(r), ...Object.keys(l)])) {
    const bv = b ? b[key] : undefined, lv = l[key], rv = r[key];
    if (Array.isArray(lv) && Array.isArray(rv)) out[key] = mergeList(key, Array.isArray(bv) ? bv : null, lv, rv);
    else if (lv && rv && typeof lv === "object" && typeof rv === "object") out[key] = mergeObj(bv && typeof bv === "object" ? bv : null, lv, rv);
    else if (!(key in l)) out[key] = rv;
    else if (!(key in r)) out[key] = lv;
    else out[key] = b && same(lv, bv) ? rv : lv;
  }
  return out;
}

// ---------- news ↔ publications ----------
function paperNewsText(p) {
  const t = p.url ? `<a href="${esc(p.url)}">${esc(p.title)}</a>` : esc(p.title);
  const v = p.short || p.venue;
  return `New paper <b>“${t}”</b>${v ? ` accepted to <b>${esc(v)}</b>` : ""}.`;
}
// Make sure every news item that describes a paper has a matching entry in Publications.
function linkPapers() {
  let created = 0;
  for (const n of data.news || []) {
    const p = n.paper;
    if (!p || !p.title || !p.title.trim()) continue;
    n.id ||= newId();
    let pub = data.publications.find((x) => x.news_id === n.id) || data.publications.find((x) => normT(x.title) === normT(p.title));
    if (!pub) { pub = SECTIONS.publications.blank(); data.publications.unshift(pub); created++; }
    pub.news_id = n.id;
    pub.title = p.title.trim();
    for (const k of ["authors", "venue", "short"]) if (p[k]) pub[k] = p[k];
    if (p.year) pub.year = p.year;
    if (p.url) {
      pub.links ||= [];
      const l = pub.links.find((x) => /paper/i.test(x.label));
      if (l) l.url = p.url; else pub.links.unshift({ label: "Paper", url: p.url });
    }
  }
  return created;
}
const gh = {
  get repo() { return localStorage.getItem("gh_repo") || guessRepo(); },
  get branch() { return localStorage.getItem("gh_branch") || "main"; },
  // The plain token lives only in this tab's session after sign-in; at rest it is encrypted (see sign-in below).
  get token() { return sessionStorage.getItem("gh_session") || ""; },
  get jobsRepo() { return localStorage.getItem("gh_jobs_repo") || "GedamuA/job-finder"; },
};
function guessRepo() {
  const h = location.hostname;
  return h.endsWith(".github.io") ? `${h.split(".")[0]}/${h}` : "GedamuA/GedamuA.github.io";
}

function setDirty(v = true) {
  dirty = v;
  const s = $("status");
  s.textContent = v ? "Unsaved changes" : sha ? "Connected · in sync with GitHub" : connError ? "GitHub not connected: " + connError : "Not connected to GitHub (add a token)";
  s.className = "status" + (v ? " dirty" : "");
  if (v) localStorage.setItem("draft", JSON.stringify({ v: 2, base, data }));
}
window.addEventListener("beforeunload", (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });

function toast(msg, err) {
  const t = $("toast"); t.textContent = msg; t.className = "show" + (err ? " err" : "");
  clearTimeout(t._h); t._h = setTimeout(() => (t.className = ""), err ? 15000 : 2500);
}

// ---------- GitHub API ----------
const b64encode = (str) => { const bytes = new TextEncoder().encode(str); let bin = ""; bytes.forEach((b) => (bin += String.fromCharCode(b))); return btoa(bin); };
const b64decode = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, "")), (c) => c.charCodeAt(0)));

async function api(path, opts = {}) {
  const repo = opts.repo || gh.repo;
  const r = await fetch(`https://api.github.com/repos/${repo}/contents/${path}`, {
    ...opts, headers: { Authorization: `Bearer ${gh.token}`, Accept: "application/vnd.github+json", ...(opts.headers || {}) },
  });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(`${r.status} ${j.message || r.statusText}. ${hint(r.status, opts.method, repo)}`); }
  return r.json();
}
function hint(status, method, repo = gh.repo) {
  if (status === 401) return "The token is wrong or expired: copy it again (starts with github_pat_ or ghp_) with no extra spaces.";
  if (status === 404) return `The token cannot see the repo "${repo}". Check the repo name, and in the token's settings choose "Only select repositories" → add ${repo.split("/")[1] || "your repo"}.`;
  if (status === 403) return method === "PUT"
    ? 'The token cannot write: in its settings set Repository permissions → Contents to "Read and write".'
    : 'The token lacks permission: set Repository permissions → Contents to "Read and write".';
  if (status === 409) return "The file changed on GitHub since you loaded it: press Save & reload from GitHub.";
  return "";
}
async function getSha(path) {
  try { return (await api(`${path}?ref=${gh.branch}`)).sha; } catch (e) { if (e.message.startsWith("404")) return null; throw e; }
}
async function putFile(path, base64, message) {
  const existing = path === DATA_PATH ? sha : await getSha(path);
  return api(path, { method: "PUT", body: JSON.stringify({ message, content: base64, branch: gh.branch, ...(existing ? { sha: existing } : {}) }) });
}

// ---------- load / save ----------
async function load() {
  connError = "";
  try {
    if (gh.token) {
      const f = await api(`${DATA_PATH}?ref=${gh.branch}`);
      data = JSON.parse(b64decode(f.content)); sha = f.sha;
    } else {
      data = await (await fetch(DATA_PATH + "?v=" + Date.now())).json(); sha = null;
    }
  } catch (e) {
    const msg = e instanceof TypeError ? `Network error (${e.message}). Check the token has no stray characters, and that your network allows api.github.com.` : e.message;
    connError = msg.split(".")[0];
    toast("Could not load from GitHub: " + msg + " (Showing the copy from the website instead.)", true);
    data = await (await fetch(DATA_PATH + "?v=" + Date.now())).json(); sha = null;
  }
  for (const k of Object.keys(SECTIONS)) if (!data[k]) data[k] = SECTIONS[k].single ? {} : [];
  base = clone(data);
  // A saved draft is merged on top of the fresh copy, so newer GitHub changes are never thrown away.
  let draft = null;
  try { draft = JSON.parse(localStorage.getItem("draft") || "null"); } catch {}
  if (draft) {
    const merged = draft.v === 2 ? mergeData(draft.base, draft.data, data) : mergeData(null, draft, data);
    if (!same(merged, data) && confirm("You have unpublished edits saved in this browser. Restore them? (Newer changes on GitHub are kept.)")) {
      data = merged; setDirty(true);
    } else { localStorage.removeItem("draft"); setDirty(false); }
  } else setDirty(false);
  renderTabs(); renderPanel();
}

async function publish() {
  if (!gh.token) { toast("Add your GitHub token in the left panel first (or use Download JSON).", true); return; }
  const btn = $("btn-publish"); btn.disabled = true; btn.textContent = "Publishing…";
  try {
    const added = linkPapers();
    // Always start from what is on GitHub right now and merge our edits into it.
    const f = await api(`${DATA_PATH}?ref=${gh.branch}`);
    const remote = JSON.parse(b64decode(f.content));
    const out = f.sha === sha && base ? data : mergeData(base, data, remote);
    sha = f.sha;
    out.updated = today();
    const res = await putFile(DATA_PATH, b64encode(JSON.stringify(out, null, 2) + "\n"), `Update site content (${today()})`);
    data = out; base = clone(out); sha = res.content.sha;
    localStorage.removeItem("draft"); setDirty(false); renderTabs(); renderPanel();
    toast("Published!" + (added ? ` ${added} paper(s) from News added to Publications.` : "") + " The site updates within a minute.");
  } catch (e) {
    toast("Publish failed: " + e.message, true);
  } finally { btn.disabled = false; btn.textContent = "Publish to GitHub"; }
}

function download() {
  data.updated = today();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + "\n"], { type: "application/json" }));
  a.download = "content.json"; a.click();
  toast("Downloaded. Replace data/content.json in your repo with this file.");
}

async function uploadImage(file) {
  if (!gh.token) { toast("Connect GitHub (token) to upload images, or type an image path.", true); return null; }
  const name = "images/" + Date.now() + "-" + file.name.toLowerCase().replace(/[^a-z0-9.]+/g, "-");
  const b64 = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result.split(",")[1]); r.readAsDataURL(file); });
  toast("Uploading " + file.name + "…");
  await putFile(name, b64, "Upload " + name);
  toast("Image uploaded.");
  return name;
}

// ---------- rendering ----------
function renderTabs() {
  $("tabs").innerHTML = Object.entries(SECTIONS).map(([k, s]) =>
    `<button data-k="${k}" class="${k === current ? "on" : ""}">${s.label}<span class="count">${s.single ? "" : (data[k] || []).length}</span></button>`).join("") +
    `<div class="tabsep"></div><button data-k="jobs" class="${current === "jobs" ? "on" : ""}">💼 Jobs <span class="count">${typeof jobsNewCount === "function" ? jobsNewCount() : ""}</span></button>` +
    `<button data-k="visitors" class="${current === "visitors" ? "on" : ""}">📊 Visitors</button>`;
  $("tabs").querySelectorAll("button").forEach((b) => (b.onclick = () => { current = b.dataset.k; filter = ""; renderTabs(); renderPanel(); }));
}

function fieldHTML(f, v, idx) {
  const id = `f-${idx}-${f.key}`;
  const cls = `field${f.wide ? " wide" : ""}`;
  switch (f.type) {
    case "textarea":
      return `<label class="${cls}"><span>${esc(f.label)}</span><textarea data-key="${f.key}" ${f.tall ? 'style="min-height:180px"' : ""}>${esc(v)}</textarea>${f.preview ? `<div class="preview">${v || ""}</div>` : ""}</label>`;
    case "check":
      return `<label class="${cls} check"><input type="checkbox" data-key="${f.key}" ${v ? "checked" : ""}> ${esc(f.label)}</label>`;
    case "csv":
      return `<label class="${cls}"><span>${esc(f.label)}</span><input data-key="${f.key}" data-csv="1" value="${esc((v || []).join(", "))}"></label>`;
    case "image":
      return `<div class="${cls}"><span>${esc(f.label)}</span><div class="imgfield"><img src="${esc(v || "")}" onerror="this.style.visibility='hidden'" onload="this.style.visibility='visible'"><input data-key="${f.key}" value="${esc(v)}" placeholder="images/… or https://…"><input type="file" accept="image/*" data-upload="${f.key}" style="max-width:200px"></div></div>`;
    case "links":
      return `<div class="${cls} sublist"><span>${esc(f.label)} <small>(e.g. Paper, Code, Project)</small></span>${(v || []).map((l, j) =>
        `<div class="subrow"><input data-link="${j}" data-part="label" value="${esc(l.label)}" placeholder="Label"><input data-link="${j}" data-part="url" value="${esc(l.url)}" placeholder="https://…"><button class="small danger" data-dellink="${j}">✕</button></div>`).join("")}
        <button class="small" data-addlink="1">+ Add link</button></div>`;
    case "paper": {
      if (!v) return "";
      const pf = [["title", "Paper title", "wide"], ["authors", "Authors (comma-separated)", "wide"], ["venue", "Venue (full)", "wide"],
                  ["short", "Venue short (e.g. TIP)", ""], ["year", "Year", ""], ["url", "Paper link (optional)", ""]];
      return `<div class="${cls} paperbox"><span>📄 ${esc(f.label)}</span><div class="row">${pf.map(([k, label, w]) =>
        `<label class="field ${w}"><span>${label}</span><input data-paper="${k}" ${k === "year" ? 'type="number"' : ""} value="${esc(v[k])}"></label>`).join("")}</div>
        <button class="small danger" data-unlink="1">Remove paper from this news</button></div>`;
    }
    default:
      return `<label class="${cls}"><span>${esc(f.label)}</span><input id="${id}" data-key="${f.key}" type="${f.type || "text"}" value="${esc(v)}"></label>`;
  }
}

function itemHTML(sec, obj, i, n) {
  const tools = sec.single ? "" : `<div class="tools">
      <button class="small" data-act="up" ${i === 0 ? "disabled" : ""}>↑</button>
      <button class="small" data-act="down" ${i === n - 1 ? "disabled" : ""}>↓</button>
      ${current === "news" && !obj.paper ? '<button class="small" data-act="linkpaper">📄 This news is about a paper</button>' : ""}
      <button class="small danger" data-act="del">Delete</button></div>`;
  const summary = sec.summary ? `<div class="summary">${esc(sec.summary(obj) || "(new)")}</div>` : "";
  return `<div class="item" data-i="${i}">${summary}<div class="row">${sec.fields.map((f) => fieldHTML(f, obj[f.key], i)).join("")}</div>${tools}</div>`;
}

function renderPanel() {
  if (current === "jobs") return renderJobs();
  if (current === "visitors") return renderVisitors();
  const sec = SECTIONS[current];
  const panel = $("panel");
  if (sec.single) {
    panel.innerHTML = `<div class="panel-head"><h2>${sec.label}</h2></div>` + itemHTML(sec, data[current], 0, 1);
  } else {
    const list = data[current];
    const shown = list.map((x, i) => [x, i]).filter(([x]) => !filter || JSON.stringify(x).toLowerCase().includes(filter.toLowerCase()));
    panel.innerHTML = `<div class="panel-head"><h2>${sec.label}</h2>
      ${list.length > 6 ? `<input id="search" placeholder="Search…" value="${esc(filter)}">` : ""}
      ${sec.sortBy ? `<button class="small" id="sort">Sort by ${sec.sortBy}</button>` : ""}
      ${sec.blankPaper ? '<button class="primary" id="addpaper">+ Add paper news</button>' : ""}
      <button class="primary" id="add">+ Add</button></div>` +
      (shown.map(([x, i]) => itemHTML(sec, x, i, list.length)).join("") || `<p>No entries yet.</p>`);
    $("add").onclick = () => { const b = sec.blank(); sec.addTop ? list.unshift(b) : list.push(b); filter = ""; setDirty(); renderTabs(); renderPanel(); panel.querySelector(".item input, .item textarea")?.focus(); };
    $("addpaper") && ($("addpaper").onclick = () => { list.unshift(sec.blankPaper()); filter = ""; setDirty(); renderTabs(); renderPanel(); panel.querySelector("[data-paper=title]")?.focus(); });
    $("sort") && ($("sort").onclick = () => { list.sort((a, b) => String(b[sec.sortBy]).localeCompare(String(a[sec.sortBy]))); setDirty(); renderPanel(); });
    const s = $("search"); if (s) { s.oninput = () => { filter = s.value; renderPanel(); const n = $("search"); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }; }
  }
  bindItems(sec);
}

function bindItems(sec) {
  $("panel").querySelectorAll(".item").forEach((el) => {
    const i = +el.dataset.i;
    const obj = sec.single ? data[current] : data[current][i];
    const refreshSummary = () => { const s = el.querySelector(".summary"); if (s && sec.summary) s.textContent = sec.summary(obj) || "(new)"; };

    el.querySelectorAll("[data-key]").forEach((inp) => {
      const k = inp.dataset.key;
      inp.addEventListener(inp.type === "checkbox" ? "change" : "input", () => {
        if (inp.type === "checkbox") obj[k] = inp.checked;
        else if (inp.dataset.csv) obj[k] = inp.value.split(",").map((s) => s.trim()).filter(Boolean);
        else if (inp.type === "number") obj[k] = inp.value === "" ? "" : +inp.value;
        else obj[k] = inp.value;
        if (k === "text" && obj.paper) obj.autotext = false;   // user wrote their own wording
        const pv = inp.parentElement.querySelector(".preview"); if (pv) pv.innerHTML = inp.value;
        const img = inp.parentElement.querySelector("img"); if (img) img.src = inp.value;
        refreshSummary(); setDirty();
      });
    });
    el.querySelectorAll("[data-paper]").forEach((inp) => {
      inp.addEventListener("input", () => {
        const k = inp.dataset.paper;
        obj.paper[k] = k === "year" ? (inp.value === "" ? "" : +inp.value) : inp.value;
        if (obj.autotext !== false || !obj.text) {
          obj.text = paperNewsText(obj.paper);
          const ta = el.querySelector('textarea[data-key="text"]'); if (ta) ta.value = obj.text;
          const pv = el.querySelector(".preview"); if (pv) pv.innerHTML = obj.text;
        }
        refreshSummary(); setDirty();
      });
      inp.addEventListener("change", () => { if (linkPapers()) toast("Added to Publications."); renderTabs(); setDirty(); });
    });
    el.querySelectorAll("[data-unlink]").forEach((b) => (b.onclick = () => {
      if (!confirm("Unlink the paper from this news item? (The publication itself stays.)")) return;
      delete obj.paper; delete obj.autotext; setDirty(); renderPanel();
    }));
    el.querySelectorAll("[data-upload]").forEach((inp) => (inp.onchange = async () => {
      if (!inp.files[0]) return;
      try { const path = await uploadImage(inp.files[0]); if (path) { obj[inp.dataset.upload] = path; setDirty(); renderPanel(); } }
      catch (e) { toast("Upload failed: " + e.message, true); }
    }));
    el.querySelectorAll("[data-link]").forEach((inp) => inp.addEventListener("input", () => { obj.links[+inp.dataset.link][inp.dataset.part] = inp.value; setDirty(); }));
    el.querySelectorAll("[data-dellink]").forEach((b) => (b.onclick = () => { obj.links.splice(+b.dataset.dellink, 1); setDirty(); renderPanel(); }));
    el.querySelectorAll("[data-addlink]").forEach((b) => (b.onclick = () => { (obj.links ||= []).push({ label: "", url: "" }); setDirty(); renderPanel(); }));
    el.querySelectorAll("[data-act]").forEach((b) => (b.onclick = () => {
      const list = data[current];
      if (b.dataset.act === "del") { if (!confirm("Delete this entry?")) return; list.splice(i, 1); }
      if (b.dataset.act === "linkpaper") {
        // Pre-fill the title from the news wording; the user corrects it if needed.
        const guess = strip(obj.text).replace(/^\s*(new\s+)?paper\s*/i, "").replace(/[“”"]/g, "").split(/\s+(accepted|published|in)\s+/i)[0].trim();
        obj.id ||= newId();
        obj.paper = { title: guess, authors: "", venue: "", short: "", year: +(obj.date || "").slice(0, 4) || new Date().getFullYear(), url: "" };
        obj.autotext = false;
      }
      if (b.dataset.act === "up" && i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
      if (b.dataset.act === "down" && i < list.length - 1) [list[i + 1], list[i]] = [list[i], list[i + 1]];
      setDirty(); renderTabs(); renderPanel();
    }));
  });
}

// ---------- init ----------
$("gh-repo").value = gh.repo; $("gh-branch").value = gh.branch; $("gh-jobs-repo").value = gh.jobsRepo;
$("gh-save").onclick = () => {
  localStorage.setItem("gh_repo", $("gh-repo").value.trim());
  localStorage.setItem("gh_branch", $("gh-branch").value.trim() || "main");
  localStorage.setItem("gh_jobs_repo", $("gh-jobs-repo").value.trim() || "GedamuA/job-finder");
  if (typeof resetJobs === "function") resetJobs();
  if (dirty && !confirm("Reloading will replace your unpublished edits with the GitHub copy (your draft stays saved in this browser). Continue?")) return;
  unlock();
};
$("btn-publish").onclick = publish;
$("btn-download").onclick = download;

// ---------- sign-in (username + password) ----------
// A static site has no server, so the password cannot be checked by one. Instead, the GitHub token is
// encrypted with the password (PBKDF2 + AES-GCM) and kept only in this browser. A wrong password cannot
// decrypt it, so nothing opens. After sign-in the plain token is kept only for this tab (sessionStorage).
// GitHub must also confirm the token belongs to the username and can write to the website repo.
const VAULT = "gh_vault", ITER = 310000;
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function keyFrom(password, salt, iter) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function sealToken(user, password, token) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFrom(password, salt, ITER), new TextEncoder().encode(token)));
  localStorage.setItem(VAULT, JSON.stringify({ user, iter: ITER, salt: b64(salt), iv: b64(iv), ct: b64(ct) }));
}
async function openToken(user, password) {
  const v = vault();
  if (!v || v.user.toLowerCase() !== user.toLowerCase()) return null;
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(v.iv) }, await keyFrom(password, unb64(v.salt), v.iter), unb64(v.ct));
    return new TextDecoder().decode(pt);
  } catch { return null; }
}
const vault = () => { try { return JSON.parse(localStorage.getItem(VAULT) || "null"); } catch { return null; } };

async function checkToken(token, repo, user) {
  const h = { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" } };
  let r, me;
  try {
    me = await fetch("https://api.github.com/user", h);
    r = await fetch(`https://api.github.com/repos/${repo}`, h);
  } catch (e) { return `Network error (${e.message}). Check your connection to api.github.com.`; }
  if (me.status === 401 || r.status === 401) return "GitHub did not accept the token: it is wrong or expired.";
  if (me.ok && user) {
    const login = (await me.json()).login || "";
    if (login && login.toLowerCase() !== user.toLowerCase()) return `This token belongs to GitHub user "${login}", not "${user}".`;
  }
  if (r.status === 404) return `The token cannot see the repo "${repo}".`;
  if (!r.ok) return `GitHub answered ${r.status}. Try again.`;
  if (!(await r.json()).permissions?.push) return `This token cannot write to "${repo}", so it cannot open the dashboard.`;
  return "";
}

let setupMode = false;
function lock(err, msg) {
  document.body.classList.add("locked");
  setupMode = !vault();
  const legacy = localStorage.getItem("gh_token"); // token saved by the older dashboard
  $("login-intro").textContent = setupMode
    ? "First sign-in on this browser: choose a dashboard password. Your GitHub token is locked with it and stored only here."
    : "Sign in with your username and dashboard password.";
  $("setup-fields").hidden = !setupMode;
  $("token-label").hidden = !!legacy; $("token-saved").hidden = !legacy;
  $("login-pass").autocomplete = setupMode ? "new-password" : "current-password";
  $("login-btn").textContent = setupMode ? "Create password and sign in" : "Sign in";
  $("login-switch").innerHTML = setupMode ? "" : 'Forgot the password, or have a new token? <a href="#" id="reset-link">Set up again</a>';
  $("reset-link")?.addEventListener("click", (e) => {
    e.preventDefault();
    if (!confirm("This removes the saved sign-in from this browser. You will need your GitHub token to set up a new password. Continue?")) return;
    localStorage.removeItem(VAULT); lock();
  });
  $("login-repo").value = gh.repo;
  if (!$("login-user").value) $("login-user").value = vault()?.user || "";
  $("login-pass").value = ""; $("login-pass2").value = "";
  const e = $("login-error"); e.textContent = err || ""; e.hidden = !err;
  const m = $("login-msg"); m.textContent = msg || ""; m.hidden = !msg;
  ($("login-user").value ? $("login-pass") : $("login-user")).focus();
}
async function unlock() {
  if (!gh.token) return lock();
  const err = await checkToken(gh.token, gh.repo, vault()?.user);
  if (err) { sessionStorage.removeItem("gh_session"); return lock(err + " Use “Set up again” with a new token."); }
  document.body.classList.remove("locked");
  $("gh-repo").value = gh.repo;
  load();
}
$("login-form").onsubmit = async (ev) => {
  ev.preventDefault();
  const user = $("login-user").value.trim(), pass = $("login-pass").value;
  const btn = $("login-btn"), label = btn.textContent; btn.disabled = true; btn.textContent = "Checking…";
  try {
    if (setupMode) {
      const token = localStorage.getItem("gh_token") || $("login-token").value.trim();
      const repo = $("login-repo").value.trim() || guessRepo();
      if (pass.length < 8) return lock("Choose a password of at least 8 characters.");
      if (pass !== $("login-pass2").value) return lock("The two passwords are different.");
      if (!token) return lock("Paste your GitHub access token.");
      const err = await checkToken(token, repo, user);
      if (err) { if (!err.startsWith("Network")) localStorage.removeItem("gh_token"); return lock(err); } // a bad old token must be replaceable
      await sealToken(user, pass, token);
      localStorage.removeItem("gh_token"); localStorage.setItem("gh_repo", repo);
      $("login-token").value = "";
      sessionStorage.setItem("gh_session", token);
    } else {
      const token = await openToken(user, pass);
      if (!token) { await new Promise((r) => setTimeout(r, 1000)); return lock("Wrong username or password."); }
      sessionStorage.setItem("gh_session", token);
    }
    await unlock();
  } finally { btn.disabled = false; if (btn.textContent === "Checking…") btn.textContent = label; }
};
$("btn-logout").onclick = () => {
  if (dirty && !confirm("You have unpublished edits. Logging out deletes them from this browser. Log out anyway?")) return;
  sessionStorage.removeItem("gh_session"); localStorage.removeItem("draft");
  dirty = false; data = null; sha = null;
  if (typeof resetJobs === "function") resetJobs();
  $("panel").innerHTML = ""; $("tabs").innerHTML = "";
  lock("", "You are logged out.");
};
unlock();

// Trigger the "Sync Google Scholar" GitHub Action right away (it also runs daily on its own).
$("btn-sync").onclick = async () => {
  if (!gh.token) { toast("Add your GitHub token first.", true); return; }
  if (dirty && !confirm("Publish or download your unsaved edits first — the sync will reload content from GitHub. Continue anyway?")) return;
  const btn = $("btn-sync"); btn.disabled = true; btn.textContent = "Syncing…";
  try {
    const r = await fetch(`https://api.github.com/repos/${gh.repo}/actions/workflows/scholar-sync.yml/dispatches`, {
      method: "POST", headers: { Authorization: `Bearer ${gh.token}`, Accept: "application/vnd.github+json" },
      body: JSON.stringify({ ref: gh.branch }),
    });
    if (r.status === 403 || r.status === 404) throw new Error(`${r.status}. Give the token Repository permissions → Actions: "Read and write" (it currently only has Contents).`);
    if (!r.ok) throw new Error(`${r.status} ${(await r.json().catch(() => ({}))).message || ""}`);
    toast("Scholar sync started. It takes about 1 minute; this page reloads the content when done.");
    setTimeout(() => { if (!dirty) load(); }, 75000);
  } catch (e) { toast("Could not start sync: " + e.message, true); }
  finally { setTimeout(() => { btn.disabled = false; btn.textContent = "↻ Sync Scholar now"; }, 75000); }
};

// ---------- Visitors (Flag Counter) ----------
// The public homepage loads a 1-pixel Flag Counter image that records each visit and its country.
// This tab shows Flag Counter's statistics page, which does not itself count as a visit.
const FLAG_COUNTER = { id: "ttW1", stats: "https://s05.flagcounter.com/more/ttW1/" };
function renderVisitors() {
  $("panel").innerHTML = `
    <div class="panel-head"><h2>📊 Visitors</h2>
      <a class="btnlink" href="https://s05.flagcounter.com/countries/${FLAG_COUNTER.id}/" target="_blank" rel="noopener">All countries ↗</a>
      <a class="btnlink" href="${FLAG_COUNTER.stats}" target="_blank" rel="noopener">Open full statistics ↗</a></div>
    <p class="jobs-meta">Visits to your homepage by country (from Flag Counter). Your own visits to the homepage are counted too.</p>
    <iframe class="visitors" src="${FLAG_COUNTER.stats}" title="Visitor statistics"></iframe>`;
}
