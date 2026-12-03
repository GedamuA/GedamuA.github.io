# Kumie Gedamu Alemu — personal academic website

Live at **https://gedamua.github.io**

## Updating content (no coding)

Open **https://gedamua.github.io/admin.html** — the dashboard.

1. First time: create a [fine-grained token](https://github.com/settings/personal-access-tokens/new)
   with access to only this repository and **Contents: Read and write**. Paste it in the
   *GitHub connection* box and press *Save & reload from GitHub*. It is stored only in that browser.
2. Pick a section (News, Publications, Grants, Experience, Education, Awards, Service, Profile),
   edit or **+ Add** entries. Thumbnails/photos can be uploaded directly.
3. Press **Publish to GitHub**. The site updates in about a minute.

Without a token you can still edit and use **Download JSON**, then replace `data/content.json` in the repo.

## Files

- `index.html`, `css/style.css`, `js/main.js` — the public page (renders `data/content.json`)
- `admin.html`, `css/admin.css`, `js/admin.js` — the dashboard
- `data/content.json` — all content
- `images/` — photo and publication thumbnails
- `serve.ps1` — local preview: `pwsh ./serve.ps1`, then open http://localhost:8765
