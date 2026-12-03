"""Sync publications and citation stats from Google Scholar into data/content.json.

- Existing publications (matched by title) get their citation count and Scholar link updated;
  the text you curated (venue, authors, highlights, links) is left alone.
- Publications that are on Scholar but not on the site are added, and a News item is created.
- Profile citation stats (citations, h-index, i10-index) are refreshed.

Runs daily from .github/workflows/scholar-sync.yml. Uses only the Python standard library.
If Google blocks the request and a SERPAPI_KEY secret is set, it falls back to SerpAPI.
"""
import datetime as dt
import difflib
import html
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data", "content.json")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
TODAY = dt.date.today().isoformat()


class Blocked(Exception):
    pass


def warn(msg):
    print(f"::warning::{msg}" if os.environ.get("GITHUB_ACTIONS") else f"WARNING: {msg}")


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "en-US,en;q=0.9"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        if e.code in (403, 429, 503):
            raise Blocked(f"HTTP {e.code}")
        raise


def text(s):
    return html.unescape(re.sub(r"<[^>]+>", "", s or "")).strip()


ROW = re.compile(
    r'<tr class="gsc_a_tr">.*?<a href="([^"]*)" class="gsc_a_at">(.*?)</a>'
    r'<div class="gs_gray">(.*?)</div><div class="gs_gray">(.*?)</div>'
    r'.*?<td class="gsc_a_c">(.*?)</td>.*?<td class="gsc_a_y">(.*?)</td>',
    re.S,
)


def fetch_scholar(user):
    pubs, stats, start = [], None, 0
    while True:
        url = f"https://scholar.google.com/citations?user={user}&hl=en&cstart={start}&pagesize=100&sortby=pubdate"
        page = get(url)
        if "gsc_a_tr" not in page:
            if start == 0:
                raise Blocked("no publication table (CAPTCHA or consent page)")
            break
        if stats is None:
            nums = [int(n) for n in re.findall(r'class="gsc_rsb_std">(\d+)<', page)]
            if len(nums) >= 6:
                stats = {"citations": nums[0], "h_index": nums[2], "i10_index": nums[4]}
        rows = ROW.findall(page)
        for href, title, authors, venue, cites, year in rows:
            venue_txt = text(re.sub(r'<span class="gs_oph">.*?</span>', "", venue))
            c = re.search(r">(\d+)<", cites)
            y = re.search(r"(\d{4})", text(year))
            pubs.append({
                "title": text(title),
                "authors": text(authors),
                "venue": clean_venue(venue_txt),
                "year": int(y.group(1)) if y else None,
                "citations": int(c.group(1)) if c else 0,
                "url": "https://scholar.google.com" + html.unescape(href),
            })
        if len(rows) < 100:
            break
        start += 100
        time.sleep(3)
    return pubs, stats


def fetch_serpapi(user, key):
    pubs, stats, start = [], None, 0
    while True:
        q = urllib.parse.urlencode({"engine": "google_scholar_author", "author_id": user, "hl": "en",
                                    "num": 100, "start": start, "sort": "pubdate", "api_key": key})
        d = json.loads(get("https://serpapi.com/search.json?" + q))
        if "error" in d:
            raise RuntimeError("SerpAPI: " + d["error"])
        if stats is None:
            t = {list(x)[0]: x[list(x)[0]].get("all") for x in d.get("cited_by", {}).get("table", [])}
            stats = {"citations": t.get("citations"), "h_index": t.get("h_index"), "i10_index": t.get("i10_index")}
        arts = d.get("articles", [])
        for a in arts:
            y = re.search(r"(\d{4})", str(a.get("year", "")))
            pubs.append({
                "title": a.get("title", ""), "authors": a.get("authors", ""), "venue": clean_venue(a.get("publication", "")),
                "year": int(y.group(1)) if y else None,
                "citations": (a.get("cited_by") or {}).get("value") or 0, "url": a.get("link", ""),
            })
        if len(arts) < 100:
            break
        start += 100
    return pubs, stats


def clean_venue(v):
    """'IEEE Access 13, 92712-92729' -> 'IEEE Access'; drops volume/issue/pages and '…'."""
    v = (v or "").replace("…", "").strip()
    return re.sub(r"[\s,]+\d[\d\s(),\-–]*$", "", v).strip(" ,")


def norm(t):
    return re.sub(r"[^a-z0-9]", "", (t or "").lower())


def find_match(sp, pubs):
    n = norm(sp["title"])
    for p in pubs:
        if norm(p.get("title")) == n:
            return p
    best, score = None, 0.0
    for p in pubs:
        s = difflib.SequenceMatcher(None, n, norm(p.get("title"))).ratio()
        if s > score:
            best, score = p, s
    return best if score >= 0.9 else None


def short_venue(venue):
    m = re.search(r"\(([A-Z][A-Za-z\-]{1,12})(?: \d{4})?\)", venue)
    if m:
        return m.group(1)
    known = {"image processing": "TIP", "circuits and systems for video": "TCSVT", "transactions on multimedia": "TMM",
             "pattern recognition": "PR", "neural information processing": "NeurIPS", "ieee access": "Access",
             "biomedical and health informatics": "JBHI", "multimedia and expo": "ICME", "image processing (icip)": "ICIP"}
    v = venue.lower()
    for k, s in known.items():
        if k in v:
            return s
    return ""


def is_mine(sp, aliases, ignore):
    t = sp["title"]
    if norm(t) in {norm(x) for x in ignore}:
        return False
    if re.match(r"^\d{4} (index|ieee|international)", t, re.I):   # journal indexes / proceedings front matter
        return False
    authors = sp["authors"]
    if "..." in authors or "…" in authors:
        return True  # list truncated by Scholar; trust it is on the profile for a reason
    return any(a.lower() in authors.lower() for a in aliases)


def main():
    with open(DATA, encoding="utf-8") as f:
        data = json.load(f)
    before = json.dumps(data, sort_keys=True)

    cfg = data.setdefault("scholar", {})
    user = cfg.get("user_id") or "dbrVI_oAAAAJ"
    aliases = data.get("profile", {}).get("aliases") or [data.get("profile", {}).get("name", "")]
    ignore = cfg.get("ignore", [])

    pubs = data.setdefault("publications", [])
    news = data.setdefault("news", [])

    # 1) News items about a paper (added in the dashboard) → make sure the paper is in Publications.
    for n in news:
        paper = n.get("paper") or {}
        if not (paper.get("title") or "").strip():
            continue
        n.setdefault("id", "n" + norm(paper["title"])[:12])
        p = next((x for x in pubs if x.get("news_id") == n["id"]), None) or find_match({"title": paper["title"]}, pubs)
        if not p:
            p = {"title": paper["title"].strip(), "authors": paper.get("authors", ""), "venue": paper.get("venue", ""),
                 "short": paper.get("short", ""), "year": paper.get("year") or "", "note": "", "image": "",
                 "selected": False, "links": [{"label": "Paper", "url": paper["url"]}] if paper.get("url") else []}
            pubs.insert(0, p)
            print(f"  + from news: {p['title']}")
        p["news_id"] = n["id"]

    # 2) Google Scholar → Publications (+ News for newly found papers).
    sch, stats = None, None
    try:
        sch, stats = fetch_scholar(user)
        source = "Google Scholar"
    except Blocked as e:
        key = os.environ.get("SERPAPI_KEY")
        if key:
            sch, stats = fetch_serpapi(user, key)
            source = "SerpAPI"
        else:
            warn(f"Google Scholar blocked the request ({e}). Scholar data not refreshed; it will retry on the next run. "
                 "Add a SERPAPI_KEY repository secret for a reliable fallback.")
    if sch is not None:
        print(f"Fetched {len(sch)} entries from {source}; stats={stats}")
    first_run = not cfg.get("synced_once")
    added = []
    for sp in sch or []:
        if not is_mine(sp, aliases, ignore):
            continue
        p = find_match(sp, pubs)
        if p:
            p["citations"] = sp["citations"]
            if sp["url"]:
                p["scholar_url"] = sp["url"]
            if not p.get("year") and sp["year"]:
                p["year"] = sp["year"]
            continue
        p = {"title": sp["title"], "authors": sp["authors"], "venue": sp["venue"], "short": short_venue(sp["venue"]),
             "year": sp["year"] or "", "note": "", "image": "", "selected": False, "links": [],
             "citations": sp["citations"], "scholar_url": sp["url"], "source": "scholar", "added": TODAY}
        pubs.append(p)
        added.append(p)
        print(f"  + new: {p['title']} ({p['year']})")

    # News for new papers. On the very first sync only recent papers get a news item,
    # so a backlog of old papers doesn't flood the news list.
    # A paper you already announced yourself (same title in any news text) gets no second item.
    this_year = dt.date.today().year
    for p in added:
        if first_run and (not p["year"] or int(p["year"]) < this_year):
            continue
        key = norm(p["title"])[:40]
        if any(key in norm(text(n.get("text"))) or norm((n.get("paper") or {}).get("title")) == norm(p["title"]) for n in news):
            continue
        venue = p["short"] or p["venue"]
        nid = "s" + key[:12]
        news.insert(0, {"id": nid, "date": TODAY, "auto": True, "autotext": True,
                        "text": f"New paper <b>“{html.escape(p['title'])}”</b>"
                                f"{' in <b>' + html.escape(venue) + '</b>' if venue else ''}.",
                        "paper": {"title": p["title"], "authors": p["authors"], "venue": p["venue"],
                                  "short": p["short"], "year": p["year"], "url": ""}})
        p["news_id"] = nid

    if stats and all(v is not None for v in stats.values()):
        data.setdefault("profile", {})["scholar_stats"] = stats
    cfg["user_id"] = user
    if sch is not None:
        cfg["synced_once"] = True

    after = json.dumps({**data, "scholar": {k: v for k, v in cfg.items() if k != "last_sync"}}, sort_keys=True)
    before_cmp = json.loads(before)
    before_cmp.get("scholar", {}).pop("last_sync", None)
    if after == json.dumps(before_cmp, sort_keys=True):
        print("No changes.")
        return 0
    cfg["last_sync"] = TODAY
    data["updated"] = TODAY
    with open(DATA, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print(f"Updated content.json: {len(added)} new publication(s).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
