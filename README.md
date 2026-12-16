# Social Planning

A small local app for keeping a running list of plans - things to do and
places to go - with a name, description, any number of labelled links (e.g. an
Instagram post, an info page, a reservations page), a date the plan might happen
on, and a location picked from a managed list (Settings page, or "Add new
location..." in any location dropdown). These were called "ideas" until the
`a3c9e1f4b2d7` migration renamed the table; the SQLite file is still
`ideas.db`.

## Run it

```bash
cd social-planning
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
alembic upgrade head
python -m app.main
```

Then open http://127.0.0.1:8020 (host/port are set in `app/config.py`).

The SQLite database (`ideas.db`) is not created by the app itself - `alembic
upgrade head` creates it. This only needs to be run once for a fresh
install; see below for how schema changes are handled from here on.

## API-first design

The backend (`app/`) is a plain JSON REST API (`/api/plans`, `/docs` for the
interactive Swagger UI) with no knowledge of the frontend. The frontend
(`static/`) is a thin vanilla-JS client with no build step, talking to the
API over `fetch`. That separation means the backend can be tested and used
entirely on its own, and the frontend can later be swapped for something
richer without touching the API.

Endpoints:

- `GET /api/plans` - list all plans. Each has `links` (`[{label, url}]`, in
  order) and a read-only `url`, the first link's address (what trip-planning reads)
- `POST /api/plans` - create a plan (`name` is the only required field); `links`
  sets its links, and the older single `url` is still accepted as the first one
- `GET /api/plans/{id}` - fetch one plan
- `PATCH /api/plans/{id}` - update any subset of fields, including
  `event_date` and `location_id` (send `null` to clear either), and `links`: the
  whole set in order, replacing what the plan has (`[]` clears them). Only http(s)
  addresses, at most 20. A different first link clears the scraped preview
- `DELETE /api/plans/{id}` - delete a plan
- `POST /api/plans/{id}/scrape` - (re-)run the scraper for the plan's first
  link and persist the result onto the plan
- `GET /api/link-labels`, `POST`, `PATCH /{id}`, `DELETE /{id}`, `POST /reorder`
  - the person's own list of link labels (Info, Tickets...), the choices in each
  link's dropdown and the Link Labels page. Unique ignoring case (409). A link
  keeps its own copy of the label's text, so renaming or deleting a label leaves
  links alone. The same feature as the lists app's links
- `GET /api/locations` - list locations, alphabetically
- `POST /api/locations` / `PATCH /api/locations/{id}` - create or rename one
  (names are unique ignoring case - 409 on a clash)
- `DELETE /api/locations/{id}` - 409 if any plan still uses it
- A location points into a country -> state/region -> city hierarchy
  (`/api/countries`, `/api/regions?country_id=`, `/api/cities?region_id=`
  or `?country_id=&no_region=true` - list, `PATCH` to rename, `DELETE`
  when unused). Entries are created by saving a location: each level is
  sent as an existing `*_id` or a `new_*` name, found-or-created under the
  level above (`crud.resolve_place`). Country is required by the Settings
  form; state and city are optional (Napa Valley has no city), and a city
  sits directly under a country only if that country has no regions.
- The optional Google place lookup fills every level in at once:
  `GET /api/locations/lookup/available`, `GET /api/locations/lookup?q=`
  (autocomplete), and `GET /api/locations/lookup/{place_id}` (details, with
  the existing country/region/city it matched). Needs `GOOGLE_MAPS_API_KEY`
  with Places API (New) enabled; without it the dropdowns alone still
  work. A `place_id` can only be added once (409).
- Plans carry an `imported` flag - true for plans the Instagram import
  created, false for ones added on the plans page. The plans page filters
  by location, source (imported / added by hand), trip status, and a text
  search, all client-side, and Export CSV downloads exactly the plans the
  filters currently show (UTF-8 with a BOM, so Excel opens it cleanly).
- `POST /api/instagram-import` - `{posts: [{permalink, caption}], location_id}`
  from the web-capture Chrome extension's saved-collection import: Claude
  (`app/ai_extraction.py`) pulls the real places out of each caption and
  each becomes a plan, URL = the source post. Posts already imported
  (matched by permalink) are skipped before calling Claude. Needs
  `ANTHROPIC_API_KEY` - 503 if unset.

## Schema changes (Alembic)

Schema is owned by migrations under `migrations/versions/`, not by wiping
`ideas.db`. To change the schema:

```bash
# 1. Edit app/models.py as usual
# 2. Generate a migration from the diff
alembic revision --autogenerate -m "short description"
# 3. Look over the generated file in migrations/versions/ - autogenerate
#    is good but not infallible (e.g. it won't detect a plain column rename
#    on its own)
# 4. Apply it
alembic upgrade head
```

This preserves existing data. Useful commands: `alembic current` (what
revision the db is at), `alembic check` (does the db match `models.py`
right now), `alembic downgrade -1` (undo the last migration).

SQLite can't `ALTER TABLE` to add a constraint directly, so
`migrations/env.py` has `render_as_batch=True` set, which makes autogenerate
wrap those changes in `op.batch_alter_table(...)` (SQLite rebuilds the table
under the hood). If autogenerate produces a `batch_op.create_foreign_key(None,
...)` / `drop_constraint(None, ...)` call, give it an explicit name in both
`upgrade()` and `downgrade()` - SQLite's batch mode needs a name to
reference, and will fail with `ValueError: Constraint must have a name`
otherwise.

## Tests

```bash
cd social-planning && source venv/bin/activate && pip install -r requirements-dev.txt && pytest
```

`tests/conftest.py` builds a throwaway SQLite file with the real migrations and points
`DATABASE_URL` at it *before* the app loads, so the suite can never reach your real
`ideas.db`; `tests/test_database_url.py` checks that, and that the migrations build the schema
the models describe. Nothing may touch the network: `requests` and the Claude client are
replaced by an error in every test, and each test that needs Google, trip-planning, Instagram
or Claude supplies its own fake. Covered: plans (CRUD, ordering, scrape results), locations and
the country/region/city hierarchy, the Google place lookup, the Instagram import (including
re-checking posts and pairing re-read names), the trips link proxy, the scraping strategies,
caption reading, and the pages themselves (they opt into the shared v2 look, load only scripts
that exist, and `style.css` holds no hard-coded colours).

## Upgrading to Postgres later

Everything goes through SQLAlchemy + Alembic, so moving off SQLite is mostly
a matter of setting the `DATABASE_URL` environment variable (read by
`app/database.py` and `migrations/env.py`; the default is the local
`ideas.db`) to a Postgres connection string,
installing a driver (`psycopg`), and running `alembic upgrade head` against
the new database - no application code depends on SQLite specifics.

## Scraping framework

`app/scraping/` holds the strategy framework for pulling a title, description,
and image out of a URL:

- `base.py` - `ScraperStrategy` interface (`matches(url)` / `scrape(url)`)
  and the `ScrapedContent` result shape
- `og_tags.py` - shared helper that fetches a page and reads its Open Graph
  meta tags (`og:title`, `og:description`, `og:image`) - the common ground
  between Instagram and Facebook (and most link-preview-friendly sites)
- `instagram.py`, `facebook.py` - the two concrete strategies, matching on
  hostname and delegating to `og_tags`
- `registry.py` - picks the first strategy whose `matches()` returns true
  for a given URL
- `service.py` - orchestrates a scrape and persists the outcome (success,
  failed, or unsupported) onto the idea via `crud.save_scrape_result`

Adding support for another site later is just a new `ScraperStrategy`
subclass registered in `registry.py`.

Note: Instagram and Facebook both increasingly gate content behind a login
wall for logged-out/bot requests, so a scrape can legitimately come back
`failed` ("No Open Graph metadata found...") for some posts even though the
strategy matched. That's surfaced back to the UI rather than treated as a
crash - scraping is a nice-to-have on top of the manually-entered fields,
never a requirement.

## Deploying

Runs as a systemd service on the Digital Ocean droplet, reached through a
Cloudflare Tunnel (no inbound ports opened on the droplet) and gated by
Cloudflare Access - see `deploy/social-planning.service`.

One-time setup on the droplet:

```bash
sudo mkdir -p /opt/apps/social-planning && sudo chown deploy:deploy /opt/apps/social-planning
# as the deploy user:
git clone https://github.com/ecooperman/social-planning.git /opt/apps/social-planning
cd /opt/apps/social-planning
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
alembic upgrade head
sudo cp deploy/social-planning.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now social-planning
```

Then add an ingress entry for `127.0.0.1:8020` to `/etc/cloudflared/config.yml`,
route DNS for its hostname (`cloudflared tunnel route dns <tunnel-name>
<hostname>`), and add a Cloudflare Access policy for that hostname.

Ongoing deploys are automatic: `.github/workflows/deploy.yml` runs on every
push to `main` - it SSHes in, pulls, reinstalls dependencies, runs `alembic
upgrade head`, and restarts the service. Needs these repo secrets set once
(Settings -> Secrets and variables -> Actions): `DO_HOST`, `DO_USER` (the
`deploy` user), `DO_SSH_KEY` (that user's private key).

## Notes

- Only `name` is required on an idea - everything else (description, URL,
  date) is optional and can be filled in later.
- Ideas are collapsed-by-default accordion cards - the same pattern as the
  jobs admin page in time-management (`jobs.html`/`jobs.js`): a single-line
  summary (title, source domain, date) that expands in place into the full
  edit form, rather than a separate view/edit mode or a modal. This keeps a
  long list scannable while still making every field editable.
- "Add Idea" is a toggle button that reveals an inline add form (again
  mirroring the jobs admin page's "+ Add New Job Opportunity"), not a modal.
- The "Fetch preview" button only appears when an idea has a URL, and calls
  `POST /api/ideas/{id}/scrape`. It can be re-run any time (e.g. after a
  transient failure) via "Re-fetch preview", and lives inside the expanded
  card alongside the scraped preview (if any).

## To do

The running to-do list for all projects is `../TODO.md` (in the personal-projects
folder, one level up; not in git).
