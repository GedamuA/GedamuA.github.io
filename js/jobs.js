// Jobs tab: reads matches from the PRIVATE job-finder repo, lets you triage them and draft
// applications. Nothing is ever sent automatically: "Open in email app" only opens a draft
// in your own mail program, and you press Send there yourself.
let jobs = null, jobStatus = {}, statusSha = null, jobsUpdated = "", jobFilter = "new", openDraft = null, jobsError = "";
const changedJobs = new Set();

function resetJobs() { jobs = null; jobStatus = {}; statusSha = null; jobsError = ""; changedJobs.clear(); }
function jobsNewCount() { return jobs ? jobs.filter((j) => !jobStatus[j.id]?.status).length : ""; }
const stateOf = (j) => jobStatus[j.id]?.status || "new";

async function loadJobs() {
  if (!gh.token) { jobsError = "Add your GitHub token (left panel) to see jobs."; return; }
  try {
    const f = await api("jobs.json?ref=main", { repo: gh.jobsRepo });
    const d = JSON.parse(b64decode(f.content));
    jobs = d.jobs || []; jobsUpdated = d.updated || "";
    try {
      const s = await api("status.json?ref=main", { repo: gh.jobsRepo });
      jobStatus = JSON.parse(b64decode(s.content)) || {}; statusSha = s.sha;
    } catch (e) { if (!e.message.startsWith("404")) throw e; jobStatus = {}; statusSha = null; }
    jobsError = "";
  } catch (e) {
    jobsError = "Could not load jobs: " + e.message +
      (e.message.startsWith("404") ? ` Edit your token at github.com/settings/personal-access-tokens and add the "${gh.jobsRepo.split("/")[1]}" repository (Contents: Read and write).` : "");
  }
}

// Save only the jobs changed here, on top of the latest status.json (so two browsers don't clash).
async function saveStatus() {
  try {
    let remote = {}, remoteSha = null;
    try {
      const s = await api("status.json?ref=main", { repo: gh.jobsRepo });
      remote = JSON.parse(b64decode(s.content)) || {}; remoteSha = s.sha;
    } catch (e) { if (!e.message.startsWith("404")) throw e; }
    for (const id of changedJobs) { if (jobStatus[id]) remote[id] = jobStatus[id]; else delete remote[id]; }
    const res = await api("status.json", { repo: gh.jobsRepo, method: "PUT", body: JSON.stringify({
      message: "Update job status", branch: "main", content: b64encode(JSON.stringify(remote, null, 2) + "\n"), ...(remoteSha ? { sha: remoteSha } : {}) }) });
    jobStatus = remote; statusSha = res.content.sha; changedJobs.clear();
  } catch (e) { toast("Could not save job status: " + e.message, true); }
}

function setJob(id, patch) {
  jobStatus[id] = { ...(jobStatus[id] || {}), ...patch, updated: today() };
  changedJobs.add(id);
  saveStatus();
}

// ---------- application letter (built from your website content) ----------
function draftFor(j) {
  const p = data.profile || {};
  const pubs = data.publications || [];
  const aliases = [p.name, ...(p.aliases || [])].filter(Boolean);
  const first = pubs.filter((x) => aliases.some((a) => (x.authors || "").trim().startsWith(a)));
  const top = [...first].sort((a, b) => (b.citations || 0) - (a.citations || 0)).slice(0, 3);
  const venues = [...new Set(pubs.map((x) => x.short).filter((s) => ["TIP", "TCSVT", "TMM", "PR", "NeurIPS", "JBHI"].includes(s)))];
  const venueNames = { TIP: "IEEE TIP", TCSVT: "IEEE TCSVT", TMM: "IEEE TMM", PR: "Pattern Recognition", NeurIPS: "NeurIPS", JBHI: "IEEE JBHI" };
  const st = p.scholar_stats;
  const edu = (data.education || [])[0];
  const grants = (data.projects || []).filter((x) => /pi/i.test(x.role || ""));
  const generic = ["ai", "(ai)", "artificial intelligence", "machine learning", "deep learning", "data science", "neural network"];
  const why = (j.why || []).filter((w) => w !== "preferred location");
  const specific = why.filter((w) => !generic.includes(w.toLowerCase()));
  const seen = new Set();
  const topics = (specific.length ? specific : why.filter((w) => w.length > 3))
    .filter((w) => { const k = normT(w); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 3);
  // "COLCOM - Postdoctoral Researcher in X" → "Postdoctoral Researcher in X"
  const parts = j.title.split(/\s+[-–—]\s+/);
  const at = parts.findIndex((x) => /postdoc|professor|lecturer|scientist|researcher|engineer|fellow|faculty|position|associate/i.test(x));
  const role = (at >= 0 ? parts.slice(at).join(" – ") : j.title).trim();
  const where = j.employer ? ` at ${titleCase(j.employer)}` : "";
  const lines = [
    "Dear Hiring Committee,",
    "",
    `I am writing to apply for the position “${role}”${where}. I am currently a ${p.title || "researcher"} at ${p.affiliation || ""}, working on ${(p.interests || []).slice(0, 4).join(", ").toLowerCase()}.`,
    "",
    `I received my ${edu ? edu.degree + " from " + edu.org : "Ph.D."}. I have published ${pubs.length}+ papers, ${first.length} as first author, in venues including ${venues.map((v) => venueNames[v]).join(", ")}` +
      (st ? `, with ${st.citations} citations on Google Scholar (h-index ${st.h_index}).` : "."),
  ];
  if (top.length) {
    lines.push("", "Representative work:");
    for (const x of top) lines.push(`- ${x.title} (${x.short || x.venue}, ${x.year})`);
  }
  if (grants.length) lines.push("", `I have led ${grants.length} funded research projects as Principal Investigator, including the ${grants[0].funder.split("—")[0].split(" - ")[0].trim()}.`);
  if (topics.length) lines.push("", `The position's focus on ${topics.join(", ").replace(/, ([^,]*)$/, " and $1")} matches my research closely, and I would be glad to contribute to this work${where}.`);
  lines.push("", "My CV and full publication list are available at https://gedamua.github.io. I would be happy to provide any further documents or references.",
    "", "Sincerely,", p.name || "", `${p.title || ""}, ${p.affiliation || ""}`, [p.email, "https://gedamua.github.io"].filter(Boolean).join(" · "));
  return { to: "", subject: `Application for ${role} – ${p.name || ""}`, body: lines.join("\n") };
}
function titleCase(s) { return s === s.toUpperCase() ? s.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/\b(Of|And|For|The|In|At)\b/g, (w) => w.toLowerCase()).replace(/\b(Ii|Iii|Iv|Vi|Vii|Viii|Ix)\b/g, (w) => w.toUpperCase()) : s; }

// ---------- rendering ----------
async function renderJobs() {
  const panel = $("panel");
  if (jobs === null && !jobsError) {
    panel.innerHTML = `<div class="panel-head"><h2>💼 Jobs</h2></div><p>Loading jobs…</p>`;
    await loadJobs(); renderTabs();
    if (current !== "jobs") return;
  }
  const counts = { new: 0, interested: 0, applied: 0, dismissed: 0 };
  (jobs || []).forEach((j) => counts[stateOf(j)]++);
  const tabs = [["new", "New"], ["interested", "★ Interested"], ["applied", "✓ Applied"], ["dismissed", "Not interested"], ["all", "All"]];
  const list = (jobs || []).filter((j) => jobFilter === "all" || stateOf(j) === jobFilter);
  panel.innerHTML = `
    <div class="panel-head"><h2>💼 Jobs</h2>
      <button class="small" id="jobs-refresh">Reload</button>
      <button class="primary" id="jobs-run" title="Search the job boards now (also runs every morning)">↻ Find jobs now</button></div>
    ${jobsError ? `<div class="item jobs-error">${esc(jobsError)}</div>` : `
    <p class="jobs-meta">Matched against your profile · updated ${esc(jobsUpdated)} · searched daily. Nothing is sent without you.</p>
    <div class="jobtabs">${tabs.map(([k, l]) => `<button data-jf="${k}" class="${jobFilter === k ? "on" : ""}">${l} <span>${k === "all" ? (jobs || []).length : counts[k]}</span></button>`).join("")}</div>
    ${list.map(jobHTML).join("") || `<p class="jobs-meta">No jobs here.</p>`}`}`;
  $("jobs-refresh").onclick = () => { resetJobs(); renderJobs(); };
  $("jobs-run").onclick = runJobSearch;
  panel.querySelectorAll("[data-jf]").forEach((b) => (b.onclick = () => { jobFilter = b.dataset.jf; openDraft = null; renderJobs(); }));
  panel.querySelectorAll(".job").forEach(bindJob);
}

function jobHTML(j) {
  const s = jobStatus[j.id] || {};
  const st = stateOf(j);
  const cls = j.score >= 70 ? "hi" : j.score >= 50 ? "mid" : "lo";
  return `<div class="item job" data-id="${j.id}">
    <div class="jobtop">
      <span class="score ${cls}" title="Match score">${j.score}</span>
      <div class="jobmain">
        <a class="jobtitle" href="${esc(j.url)}" target="_blank" rel="noopener">${esc(j.title)}</a>
        <div class="jobsub">${esc(titleCase(j.employer || ""))}${j.location ? " · " + esc(j.location) : ""} · <span class="muted">${esc(j.source)} · posted ${esc(j.posted)}</span></div>
        <div class="why">${(j.why || []).map((w) => `<span>${esc(w)}</span>`).join("")}</div>
        ${s.note ? `<div class="jobnote">📝 ${esc(s.note)}</div>` : ""}
      </div>
    </div>
    <div class="tools">
      ${st !== "interested" ? '<button class="small" data-ja="interested">★ Interested</button>' : ""}
      <button class="small primary-soft" data-ja="draft">✉ Draft application</button>
      ${st !== "applied" ? '<button class="small" data-ja="applied">✓ Mark applied</button>' : `<span class="applied">Applied ${esc(s.applied_on || "")}</span>`}
      ${st !== "dismissed" ? '<button class="small danger" data-ja="dismissed">Not interested</button>' : ""}
      ${st !== "new" ? '<button class="small" data-ja="new">Reset</button>' : ""}
    </div>
    ${openDraft === j.id ? draftHTML(j, s.draft || draftFor(j)) : ""}
  </div>`;
}

function draftHTML(j, d) {
  return `<div class="draft">
    <div class="row">
      <label class="field"><span>To (email from the job posting, if it accepts email applications)</span><input data-d="to" value="${esc(d.to)}" placeholder="recruitment@university.edu"></label>
      <label class="field wide"><span>Subject</span><input data-d="subject" value="${esc(d.subject)}"></label>
      <label class="field wide"><span>Letter — edit freely; it is saved privately</span><textarea data-d="body" style="min-height:340px">${esc(d.body)}</textarea></label>
      <label class="field wide"><span>Private note (deadline, contact, documents needed…)</span><input data-d="note" value="${esc(jobStatus[j.id]?.note || "")}"></label>
    </div>
    <div class="tools">
      <button class="small" data-dd="regen">↺ Regenerate letter</button>
      <button class="small" data-dd="copy">Copy letter</button>
      <button class="small" data-dd="save">Save draft</button>
      <a class="btnlink" href="${esc(j.url)}" target="_blank" rel="noopener">Open job posting ↗</a>
      <button class="small primary" data-dd="mail">Open in email app…</button>
    </div>
    <p class="hint">“Open in email app” only prepares the email in your mail program. Check it, attach your CV, and press Send there yourself.</p>
  </div>`;
}

function bindJob(el) {
  const id = el.dataset.id, j = jobs.find((x) => x.id === id);
  const read = () => {
    const g = (k) => el.querySelector(`[data-d="${k}"]`)?.value ?? "";
    return { draft: { to: g("to").trim(), subject: g("subject"), body: g("body") }, note: g("note").trim() };
  };
  el.querySelectorAll("[data-ja]").forEach((b) => (b.onclick = () => {
    const a = b.dataset.ja;
    if (a === "draft") { openDraft = openDraft === id ? null : id; renderJobs(); return; }
    if (a === "new") setJob(id, { status: "" });
    else setJob(id, { status: a, ...(a === "applied" ? { applied_on: today() } : {}) });
    if (openDraft === id && a !== "applied") openDraft = null;
    renderTabs(); renderJobs();
  }));
  el.querySelectorAll("[data-dd]").forEach((b) => (b.onclick = async () => {
    const a = b.dataset.dd, { draft, note } = read();
    if (a === "regen") { if (!confirm("Replace your edited letter with a fresh one?")) return; setJob(id, { draft: draftFor(j) }); renderJobs(); }
    if (a === "copy") { await navigator.clipboard.writeText(draft.body); toast("Letter copied."); }
    if (a === "save") { setJob(id, { draft, note, status: stateOf(j) === "new" ? "interested" : stateOf(j) }); toast("Draft saved privately."); renderTabs(); }
    if (a === "mail") {
      if (draft.to && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(draft.to)) { toast("That email address doesn't look right.", true); return; }
      if (!confirm(`Open this application in your email app?\n\nTo: ${draft.to || "(you'll fill it in)"}\nSubject: ${draft.subject}\n\nNothing is sent until you press Send in your email app.`)) return;
      setJob(id, { draft, note, status: stateOf(j) === "new" ? "interested" : stateOf(j) });
      location.href = `mailto:${encodeURIComponent(draft.to)}?subject=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.body)}`;
      setTimeout(() => { if (confirm("Did you send the application? Mark this job as applied?")) { setJob(id, { status: "applied", applied_on: today() }); renderTabs(); renderJobs(); } }, 1500);
    }
  }));
}

async function runJobSearch() {
  if (!gh.token) { toast("Add your GitHub token first.", true); return; }
  const btn = $("jobs-run"); btn.disabled = true; btn.textContent = "Searching…";
  try {
    const r = await fetch(`https://api.github.com/repos/${gh.jobsRepo}/actions/workflows/find-jobs.yml/dispatches`, {
      method: "POST", headers: { Authorization: `Bearer ${gh.token}`, Accept: "application/vnd.github+json" }, body: JSON.stringify({ ref: "main" }) });
    if (r.status === 403 || r.status === 404) throw new Error(`${r.status}. Give the token Actions: "Read and write" on the ${gh.jobsRepo.split("/")[1]} repository.`);
    if (!r.ok) throw new Error(String(r.status));
    toast("Job search started; results appear in about 2 minutes.");
    setTimeout(() => { if (current === "jobs") { resetJobs(); renderJobs(); } }, 120000);
  } catch (e) { toast("Could not start the job search: " + e.message, true); }
  finally { setTimeout(() => { if ($("jobs-run")) { $("jobs-run").disabled = false; $("jobs-run").textContent = "↻ Find jobs now"; } }, 3000); }
}
