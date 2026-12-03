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
    blank: () => ({ date: today(), text: "" }), fields: [
      { key: "date", label: "Date", type: "date" },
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
let data = null, sha = null, connError = "", dirty = false, current = "news", filter = "";
const gh = {
  get repo() { return localStorage.getItem("gh_repo") || guessRepo(); },
  get branch() { return localStorage.getItem("gh_branch") || "main"; },
  get token() { return localStorage.getItem("gh_token") || ""; },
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
  if (v) localStorage.setItem("draft", JSON.stringify(data));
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
  const r = await fetch(`https://api.github.com/repos/${gh.repo}/contents/${path}`, {
    ...opts, headers: { Authorization: `Bearer ${gh.token}`, Accept: "application/vnd.github+json", ...(opts.headers || {}) },
  });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(`${r.status} ${j.message || r.statusText}. ${hint(r.status, opts.method)}`); }
  return r.json();
}
function hint(status, method) {
  if (status === 401) return "The token is wrong or expired: copy it again (starts with github_pat_ or ghp_) with no extra spaces.";
  if (status === 404) return `The token cannot see the repo "${gh.repo}". Check the repo name, and in the token's settings choose "Only select repositories" → ${gh.repo.split("/")[1] || "your repo"}.`;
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
  const draft = localStorage.getItem("draft");
  if (draft && draft !== JSON.stringify(data) && confirm("You have unpublished edits saved in this browser. Restore them?")) {
    data = JSON.parse(draft); setDirty(true);
  } else { localStorage.removeItem("draft"); setDirty(false); }
  for (const k of Object.keys(SECTIONS)) if (!data[k]) data[k] = SECTIONS[k].single ? {} : [];
  renderTabs(); renderPanel();
}

async function publish() {
  if (!gh.token) { toast("Add your GitHub token in the left panel first (or use Download JSON).", true); return; }
  const btn = $("btn-publish"); btn.disabled = true; btn.textContent = "Publishing…";
  try {
    if (!sha) sha = await getSha(DATA_PATH);
    data.updated = today();
    const res = await putFile(DATA_PATH, b64encode(JSON.stringify(data, null, 2) + "\n"), `Update site content (${today()})`);
    sha = res.content.sha; localStorage.removeItem("draft"); setDirty(false);
    toast("Published! GitHub Pages usually updates within a minute.");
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
    `<button data-k="${k}" class="${k === current ? "on" : ""}">${s.label}<span class="count">${s.single ? "" : (data[k] || []).length}</span></button>`).join("");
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
    default:
      return `<label class="${cls}"><span>${esc(f.label)}</span><input id="${id}" data-key="${f.key}" type="${f.type || "text"}" value="${esc(v)}"></label>`;
  }
}

function itemHTML(sec, obj, i, n) {
  const tools = sec.single ? "" : `<div class="tools">
      <button class="small" data-act="up" ${i === 0 ? "disabled" : ""}>↑</button>
      <button class="small" data-act="down" ${i === n - 1 ? "disabled" : ""}>↓</button>
      <button class="small danger" data-act="del">Delete</button></div>`;
  const summary = sec.summary ? `<div class="summary">${esc(sec.summary(obj) || "(new)")}</div>` : "";
  return `<div class="item" data-i="${i}">${summary}<div class="row">${sec.fields.map((f) => fieldHTML(f, obj[f.key], i)).join("")}</div>${tools}</div>`;
}

function renderPanel() {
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
      <button class="primary" id="add">+ Add</button></div>` +
      (shown.map(([x, i]) => itemHTML(sec, x, i, list.length)).join("") || `<p>No entries yet.</p>`);
    $("add").onclick = () => { const b = sec.blank(); sec.addTop ? list.unshift(b) : list.push(b); filter = ""; setDirty(); renderTabs(); renderPanel(); panel.querySelector(".item input, .item textarea")?.focus(); };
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
        const pv = inp.parentElement.querySelector(".preview"); if (pv) pv.innerHTML = inp.value;
        const img = inp.parentElement.querySelector("img"); if (img) img.src = inp.value;
        refreshSummary(); setDirty();
      });
    });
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
      if (b.dataset.act === "up" && i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
      if (b.dataset.act === "down" && i < list.length - 1) [list[i + 1], list[i]] = [list[i], list[i + 1]];
      setDirty(); renderTabs(); renderPanel();
    }));
  });
}

// ---------- init ----------
$("gh-repo").value = gh.repo; $("gh-branch").value = gh.branch; $("gh-token").value = gh.token;
$("gh-save").onclick = () => {
  localStorage.setItem("gh_repo", $("gh-repo").value.trim());
  localStorage.setItem("gh_branch", $("gh-branch").value.trim() || "main");
  localStorage.setItem("gh_token", $("gh-token").value.trim());
  if (dirty && !confirm("Reloading will replace your unpublished edits with the GitHub copy (your draft stays saved in this browser). Continue?")) return;
  load();
};
$("btn-publish").onclick = publish;
$("btn-download").onclick = download;
load();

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
