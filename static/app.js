const API_BASE = "/api/plans";
const LOCATIONS_API = "/api/locations";

// Loaded once per page load. The full list is managed on settings.html, but a
// new one can also be added straight from any location dropdown here ("Add new
// location..."): just its name, with its country, state and city left for
// Settings.
let locations = [];
const ADD_LOCATION = "__add_location__";

async function loadLocations() {
  locations = await Global.fetchJSON(LOCATIONS_API);
  const select = document.getElementById("new-location");
  wireLocationSelect(select);
  fillLocationSelect(select, null);
}

// Picked from a list, never typed - see models.Location's docstring. The
// select remembers what it shows (select._locationId) so cancelling "Add new
// location..." can put it back.
function fillLocationSelect(select, selectedId) {
  select.innerHTML = "";
  select.appendChild(Global.el("option", { value: "", text: "— None —" }));
  for (const loc of locations) {
    select.appendChild(Global.el("option", { value: String(loc.id), text: loc.name }));
  }
  select.appendChild(Global.el("option", { value: ADD_LOCATION, text: "Add new location..." }));
  select._locationId = selectedId == null ? "" : String(selectedId);
  select.value = select._locationId;
}

// Every location dropdown on the page, so a location added from one shows up
// in all of them (each keeping what it has picked).
function refreshLocationSelects() {
  for (const select of document.querySelectorAll("select[data-location-select]")) {
    fillLocationSelect(select, select._locationId || null);
  }
}

// Adds a location by name; one that already exists (any capitalisation) is
// reused rather than refused. Resolves with its id, or null if it couldn't be
// added (the error is shown).
async function addLocation(name) {
  const existing = locations.find((loc) => loc.name.toLowerCase() === name.toLowerCase());
  if (existing) return existing.id;
  try {
    const created = await Global.fetchJSON(LOCATIONS_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    locations.push(created);
    locations.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    Global.showMessage(`Added the location "${created.name}". Its country, state and city can be filled in on the Settings page.`, "success");
    return created.id;
  } catch (err) {
    Global.showMessage(err.message, "error");
    return null;
  }
}

// Makes a select a location dropdown: "Add new location..." asks for a name in
// place and picks the new location.
function wireLocationSelect(select) {
  select.dataset.locationSelect = "";
  select.addEventListener("change", () => {
    if (select.value !== ADD_LOCATION) {
      select._locationId = select.value;
      return;
    }
    select.value = select._locationId || "";
    Global.askForName(
      select,
      { placeholder: "New location, e.g. Salem, MA", maxlength: 120, formClass: "location-new-form", inputClass: "location-new-name", submit: addLocation },
      (id) => {
        if (id == null) return;
        select._locationId = String(id);
        refreshLocationSelects();
      }
    );
  });
}

function locationSelectValue(select) {
  return select.value ? Number(select.value) : null;
}

// --- trips link (trip-planning) -----------------------------------------------
// Activities created from plans live in the trips app (Activity.plan_id);
// this page proxies to it via /api/trips-link - see routers/trips_link.py.
// Loaded once alongside the plans, and failing soft: if the trips app is
// down, plans still load, just without the Trips section.

const TRIPS_LINK_API = "/api/trips-link";
let trips = [];
let tripLinks = [];
let tripsUrl = "";
let tripsAvailable = false;

async function loadTripsLink() {
  try {
    const [tripList, linkData] = await Promise.all([
      Global.fetchJSON(`${TRIPS_LINK_API}/trips`),
      Global.fetchJSON(`${TRIPS_LINK_API}/links`),
    ]);
    trips = tripList;
    tripLinks = linkData.links;
    tripsUrl = linkData.trips_url;
    tripsAvailable = true;
  } catch (err) {
    tripsAvailable = false;
    console.error("Trips app unavailable", err);
  }
}

function linksForPlan(planId) {
  return tripLinks.filter((link) => link.plan_id === planId);
}

async function loadPlans() {
  allPlans = await Global.fetchJSON(API_BASE);
  initFilters();
  renderPlans();
}

// --- filters ----------------------------------------------------------------
//
// All client-side over the full list (it's loaded whole anyway), same as
// trip-planning's places page: each multiselect narrows by its own field,
// empty means "any", and they combine with AND. Search matches name and
// description.

let allPlans = [];
const filters = { location: new Set(), source: new Set(), trips: new Set(), check: new Set(), search: "" };
const NO_LOCATION = "none";

// The location filter is remembered in this browser (only this browser, not
// the account), so the page opens on the same place(s) next time. Storage
// can be blocked or cleared (private windows): then it just isn't remembered.
const LOCATION_FILTER_KEY = "plans-location-filter";

function loadSavedLocationFilter() {
  try {
    const saved = JSON.parse(localStorage.getItem(LOCATION_FILTER_KEY) || "[]");
    if (Array.isArray(saved)) filters.location = new Set(saved.map(String));
  } catch {
    // unreadable or blocked: start with all locations
  }
}

function saveLocationFilter() {
  try {
    if (filters.location.size) localStorage.setItem(LOCATION_FILTER_KEY, JSON.stringify([...filters.location]));
    else localStorage.removeItem(LOCATION_FILTER_KEY);
  } catch {
    // blocked: not remembered this time
  }
}

loadSavedLocationFilter();

function onTrip(plan) {
  return linksForPlan(plan.id).some((link) => link.trip_id);
}

// --- parsed location -----------------------------------------------------
//
// Imported plans carry where Claude read the place to be from its caption
// (parsed_city/region/country - see models.Plan), next to the location the
// whole import was filed under. locationCheck compares the most specific
// level both have: city (and region too, when both have one, so Salem MA
// vs Salem OR doesn't pass), else region, else country.

function parsedLocationLabel(plan) {
  return [plan.parsed_city, plan.parsed_region, plan.parsed_country].filter(Boolean).join(", ");
}

function locationCheck(plan) {
  const loc = plan.location;
  if (!loc || !parsedLocationLabel(plan)) return "unknown";
  const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const city = loc.city && loc.city.name;
  const region = loc.region && loc.region.name;
  const country = loc.country && loc.country.name;
  if (plan.parsed_city && city) {
    if (!same(plan.parsed_city, city)) return "different";
    return plan.parsed_region && region && !same(plan.parsed_region, region) ? "different" : "match";
  }
  if (plan.parsed_region && region) return same(plan.parsed_region, region) ? "match" : "different";
  if (plan.parsed_country && country) return same(plan.parsed_country, country) ? "match" : "different";
  return "unknown";
}

// Existing locations (the Settings page's list - never a new one) that sit
// exactly where the caption says the place is: same city (and region and
// country, where both sides have them); or, when the caption only names a
// region or country, a location at that level with nothing more specific.
// Matched through the country/region/city entries, not the display name.
function locationsMatchingParsed(plan) {
  const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const fits = (part, value) => !value || !part || same(part.name, value);
  return locations.filter((loc) => {
    if (loc.id === plan.location_id) return false;
    if (!fits(loc.country, plan.parsed_country)) return false;
    if (plan.parsed_city) return loc.city && same(loc.city.name, plan.parsed_city) && fits(loc.region, plan.parsed_region);
    if (plan.parsed_region) return !loc.city && loc.region && same(loc.region.name, plan.parsed_region);
    if (plan.parsed_country) return !loc.city && !loc.region && loc.country;
    return false;
  });
}

function planMatches(plan) {
  if (filters.location.size && !filters.location.has(plan.location_id == null ? NO_LOCATION : String(plan.location_id))) return false;
  if (filters.source.size && !filters.source.has(plan.imported ? "imported" : "manual")) return false;
  if (filters.trips.size && !filters.trips.has(onTrip(plan) ? "on" : "off")) return false;
  if (filters.check.size && !filters.check.has(locationCheck(plan))) return false;
  if (filters.search) {
    const haystack = `${plan.name} ${plan.description || ""}`.toLowerCase();
    if (!haystack.includes(filters.search)) return false;
  }
  return true;
}

function filtersActive() {
  return (
    filters.location.size > 0 ||
    filters.source.size > 0 ||
    filters.trips.size > 0 ||
    filters.check.size > 0 ||
    filters.search !== ""
  );
}

function renderPlans() {
  const list = document.getElementById("plans-list");
  list.innerHTML = "";
  const shown = allPlans.filter(planMatches);
  for (const plan of shown) list.appendChild(planCardElement(plan));
  updatePlanCounts(shown.length);
}

function updatePlanCounts(shownCount = document.querySelectorAll("#plans-list .item-card").length) {
  const count = document.getElementById("plan-count");
  count.textContent = !allPlans.length ? "" : filtersActive() ? `${shownCount} of ${allPlans.length}` : `${allPlans.length}`;
  document.getElementById("empty-state").hidden = allPlans.length !== 0;
  document.getElementById("filtered-empty").hidden = !(allPlans.length > 0 && shownCount === 0 && filtersActive());
}

function filterMultiSelect(mountId, key, options, placeholder) {
  const mount = document.getElementById(mountId);
  mount.innerHTML = "";
  // Drop any selection whose option no longer exists (e.g. a location that
  // no plan uses any more) so it can't silently hide everything.
  const valid = new Set(options.map((o) => String(o.value)));
  filters[key] = new Set([...filters[key]].filter((v) => valid.has(v)));
  if (key === "location") saveLocationFilter(); // forget a remembered location no plan uses any more
  mount.appendChild(
    Global.buildMultiSelect({
      options,
      selected: [...filters[key]],
      placeholder,
      onChange: (selected) => {
        filters[key] = new Set(selected.map(String));
        if (key === "location") saveLocationFilter();
        renderPlans();
      },
    })
  );
}

// Rebuilt after every full reload, so the location options track which
// locations plans actually use.
function initFilters() {
  const used = new Map();
  let anyWithout = false;
  for (const plan of allPlans) {
    if (plan.location) used.set(plan.location.id, plan.location.name);
    else anyWithout = true;
  }
  const locationOptions = [...used.entries()]
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([id, name]) => ({ value: id, label: name }));
  if (anyWithout) locationOptions.push({ value: NO_LOCATION, label: "No location" });
  filterMultiSelect("location-filter-mount", "location", locationOptions, "All locations");

  filterMultiSelect(
    "source-filter-mount",
    "source",
    [
      { value: "imported", label: "Imported" },
      { value: "manual", label: "Added by hand" },
    ],
    "All sources"
  );

  // Only meaningful when the trips app answered - see loadTripsLink.
  filterMultiSelect(
    "check-filter-mount",
    "check",
    [
      { value: "match", label: "Caption matches location" },
      { value: "different", label: "Caption suggests elsewhere" },
      { value: "unknown", label: "Caption doesn't say" },
    ],
    "Any location check"
  );

  const tripsMount = document.getElementById("trips-filter-mount");
  if (tripsAvailable) {
    filterMultiSelect(
      "trips-filter-mount",
      "trips",
      [
        { value: "on", label: "On a trip" },
        { value: "off", label: "Not on a trip yet" },
      ],
      "Any trip status"
    );
  } else {
    tripsMount.innerHTML = "";
    filters.trips = new Set();
  }
}

// --- export -----------------------------------------------------------------
//
// Exactly what the filters currently show, as a CSV built right here from
// the loaded list (no server round trip, so it can't drift from what's on
// screen). The leading byte-order mark makes Excel read it as UTF-8, so
// accented names and emoji in Instagram captions come through intact.

function csvCell(value) {
  const text = value == null ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function exportPlans() {
  const shown = allPlans.filter(planMatches);
  if (!shown.length) {
    Global.showMessage("No plans to export with the current filters.", "error");
    return;
  }
  const header = [
    "Name",
    "Description",
    "Links",
    "Location",
    "City",
    "State / region",
    "Country",
    "Parsed location",
    "Location check",
    "Date",
    "Source",
    "Trips",
    "Added",
  ];
  const checkLabels = { match: "Matches", different: "Different", unknown: "Unknown" };
  const rows = shown.map((plan) => {
    const loc = plan.location;
    const trips = [...new Set(linksForPlan(plan.id).map((l) => l.trip_location || "Activity (no trip)"))].join("; ");
    return [
      plan.name,
      plan.description,
      // Every link on its own line in the one cell, its label first when it has one.
      (plan.links || []).map((l) => (l.label ? `${l.label}: ${l.url}` : l.url)).join("\n"),
      loc && loc.name,
      loc && loc.city && loc.city.name,
      loc && loc.region && loc.region.name,
      loc && loc.country && loc.country.name,
      parsedLocationLabel(plan),
      checkLabels[locationCheck(plan)],
      Global.toISODate(plan.event_date),
      plan.imported ? "Imported" : "Added by hand",
      trips,
      Global.toISODate(plan.created_at),
    ];
  });
  const csv = "\ufeff" + [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");

  // Name the file after the one location filtered to, when it's just one.
  const onlyLocation =
    filters.location.size === 1 ? allPlans.find((p) => String(p.location_id) === [...filters.location][0])?.location?.name : null;
  const slug = (onlyLocation || "plans").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const link = Global.el("a", {
    href: URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })),
    download: `${slug}-${new Date().toISOString().slice(0, 10)}.csv`,
  });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  Global.showMessage(`Exported ${shown.length} plan${shown.length === 1 ? "" : "s"}.`, "success");
}

function initSearch() {
  const input = document.getElementById("plan-search");
  let timer = null;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      filters.search = input.value.trim().toLowerCase();
      renderPlans();
    }, 200);
  });
}

// Each plan is a collapsed-by-default accordion: a single-line summary row
// (title, source domain, date) that expands into the full edit form in
// place - no separate "view" vs "edit" mode, and no modal. This mirrors the
// jobs admin page (jobs.html/jobs.js) in time-management, which solves the
// same "lots of rows, only show the full form for the one you're touching"
// problem the same way.
function planCardElement(plan, { expanded = false } = {}) {
  const card = Global.el("div", { class: "item-card" + (expanded ? " expanded" : ""), "data-id": plan.id });

  const summary = Global.el("button", { type: "button", class: "item-summary", "aria-expanded": String(expanded) });
  summary.appendChild(Global.el("span", { class: "item-summary-title", text: plan.name }));

  // The first link is the primary one: its site shows on the row (and it is
  // the one a preview is fetched for); "+N" says there are more inside.
  const primary = plan.links && plan.links.length ? plan.links[0] : null;
  const domain = primary ? Global.domainFromUrl(primary.url) : null;
  if (domain) {
    const domainLink = Global.el("a", {
      class: "item-badge item-badge-domain",
      href: primary.url,
      target: "_blank",
      rel: "noopener noreferrer",
      title: primary.label ? `${primary.label}: ${domain}` : `Open ${domain}`,
      text: domain,
    });
    // Opening the source link shouldn't also toggle the accordion.
    domainLink.addEventListener("click", (e) => e.stopPropagation());
    summary.appendChild(domainLink);
    if (plan.links.length > 1) {
      summary.appendChild(
        Global.el("span", {
          class: "item-badge item-badge-muted item-badge-more-links",
          title: `${plan.links.length} links`,
          text: `+${plan.links.length - 1}`,
        })
      );
    }
  }

  if (plan.location) {
    summary.appendChild(Global.el("span", { class: "item-badge", text: plan.location.name }));
  }

  const onTrips = [...new Set(linksForPlan(plan.id).map((l) => l.trip_location).filter(Boolean))];
  if (onTrips.length) {
    summary.appendChild(Global.iconBadge("plane", onTrips.join(", "), "item-badge-trip"));
  }

  if (locationCheck(plan) === "different") {
    summary.appendChild(
      Global.iconBadge(
        "alert-triangle",
        [plan.parsed_city, plan.parsed_region].filter(Boolean).join(", ") || plan.parsed_country,
        "item-badge-warning",
        `The caption suggests this is in ${parsedLocationLabel(plan)}, not ${plan.location.name}`
      )
    );
  }

  const dateLabel = Global.formatDateBadge(plan.event_date);
  if (dateLabel) {
    summary.appendChild(Global.el("span", { class: "item-badge item-badge-date", text: dateLabel }));
  }

  summary.appendChild(Global.el("span", { class: "item-chevron", "aria-hidden": "true", text: "▸" }));

  const details = Global.el("div", { class: "item-details" + (expanded ? "" : " hidden") });

  Global.wireAccordionToggle(card, summary, details);

  card.append(summary, details);
  details.appendChild(buildPlanDetails(card, plan));
  return card;
}

function buildPlanDetails(card, plan) {
  const wrap = Global.el("div", { class: "item-details-inner" });

  const nameInput = Global.el("input", { type: "text", value: plan.name, required: "required" });
  const descInput = Global.el("textarea", { rows: "2" });
  descInput.value = plan.description || "";
  const dateInput = Global.el("input", { type: "date", value: Global.toISODate(plan.event_date) });
  const locationSelect = Global.el("select");
  wireLocationSelect(locationSelect);
  fillLocationSelect(locationSelect, plan.location_id);

  const fields = Global.el("div", { class: "item-fields" }, [
    Global.el("div", { class: "field" }, [Global.el("label", { text: "Name" }), nameInput]),
    Global.el("div", { class: "field" }, [Global.el("label", { text: "Description" }), descInput]),
    Global.el("div", { class: "field" }, [Global.el("label", { text: "Date" }), dateInput]),
    Global.el("div", { class: "field" }, [Global.el("label", { text: "Location" }), locationSelect]),
  ]);
  // The links save themselves as soon as they change (like the lists app's),
  // one after another through this queue; Save waits for them first.
  const scrapeHost = Global.el("div");
  const renderScrape = () => {
    scrapeHost.replaceChildren();
    if (plan.links && plan.links.length) scrapeHost.appendChild(buildScrapeSection(card, plan));
  };
  const linksQueue = createSaveQueue();
  const linksEditor = buildLinksEditor(plan, {
    queue: linksQueue,
    onSaved() {
      allPlans = allPlans.map((p) => (p.id === plan.id ? plan : p));
      refreshSummary(card, plan);
      renderScrape();
    },
  });
  fields.insertBefore(
    Global.el("div", { class: "field field-links" }, [Global.el("label", { text: "Links" }), linksEditor]),
    fields.children[2] // after Name and Description, where the one URL used to be
  );
  wrap.appendChild(fields);

  if (plan.imported) {
    wrap.appendChild(buildCaptionSection(card, plan));
  }

  renderScrape();
  wrap.appendChild(scrapeHost);

  if (tripsAvailable) {
    wrap.appendChild(buildTripsSection(card, plan));
  }

  const actions = Global.el("div", { class: "item-actions" });

  const deleteBtn = Global.el("button", {
    type: "button",
    class: "danger-btn",
    text: "Delete",
    onclick: async () => {
      if (!confirm(`Delete "${plan.name}"?`)) return;
      await Global.fetchJSON(`${API_BASE}/${plan.id}`, { method: "DELETE" });
      card.remove();
      allPlans = allPlans.filter((p) => p.id !== plan.id);
      Global.showMessage(`Deleted "${plan.name}".`, "success");
      updatePlanCounts();
    },
  });

  const saveBtn = Global.el("button", {
    type: "button",
    class: "save-btn",
    text: "Save",
    onclick: async () => {
      const name = nameInput.value.trim();
      if (!name) {
        Global.showMessage("Name is required.", "error");
        return;
      }
      try {
        // A link being edited saves itself as you leave its field; let that
        // land first so the card redrawn below shows it.
        await linksQueue.settled();
        const updated = await Global.fetchJSON(`${API_BASE}/${plan.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name,
            description: descInput.value.trim() || null,
            event_date: Global.dateInputToISO(dateInput.value),
            location_id: locationSelectValue(locationSelect),
          }),
        });
        Global.showMessage(`Saved "${name}".`, "success");
        allPlans = allPlans.map((p) => (p.id === updated.id ? updated : p));
        // Closed again, so it's plain the save went through.
        const saved = planCardElement(updated);
        card.replaceWith(saved);
        if (Global.showSaved) Global.showSaved(saved);
      } catch (err) {
        Global.showMessage(err.message, "error");
      }
    },
  });

  actions.append(deleteBtn, saveBtn);
  wrap.appendChild(actions);
  return wrap;
}

// Redraws a card's collapsed row in place (after its links changed), keeping
// the open details and whatever is being typed in them.
function refreshSummary(card, plan) {
  const fresh = planCardElement(plan).querySelector(".item-summary");
  const current = card.querySelector(".item-summary");
  fresh.setAttribute("aria-expanded", current.getAttribute("aria-expanded"));
  const details = card.querySelector(".item-details");
  current.replaceWith(fresh);
  Global.wireAccordionToggle(card, fresh, details);
}

// --- links ---
//
// The lists app's links feature, for plans. A plan has any number of links,
// each an address plus an optional label saying what it is (Info, Tickets...).
// The label is picked from the person's own list of link labels (the Link
// Labels page) so it can't be mistyped, and "Add new label..." in the dropdown
// adds one to that list on the spot. The first link is the primary one
// (previewed, and shown on the collapsed row); drag the handle to change which
// that is. Each change is saved as soon as it is made: the whole set of links
// is sent, in order.

const LINK_LABELS_API = "/api/link-labels";
const WEB_ADDRESS = /^https?:\/\/\S+$/i;
const NOT_A_WEB_ADDRESS = "A link must be a web address starting with http:// or https://";
const ADD_LABEL = "__add__";
let linkLabels = [];

// The person's own label names, in their order. Loaded once with the page; a
// failure just leaves the dropdown with fewer choices.
async function loadLinkLabels() {
  try {
    linkLabels = (await Global.fetchJSON(LINK_LABELS_API)).map((l) => l.name);
  } catch (err) {
    console.error("Failed to load link labels", err);
  }
}

// Runs saves one at a time, in order, so a quick second edit can't be
// overtaken by the first; settled() waits for whatever is in flight.
function createSaveQueue() {
  let tail = Promise.resolve();
  return {
    run(task) {
      const result = tail.then(task);
      tail = result.catch(() => {});
      return result;
    },
    settled() {
      return tail;
    },
  };
}

// The choices for one link's label: no label, then the person's labels, then
// the link's own current label if it isn't one of them (one since deleted) so
// it doesn't silently vanish on edit, then the way to make a new one.
function fillLabelOptions(select, current) {
  const names = current && !linkLabels.includes(current) ? [...linkLabels, current] : linkLabels;
  const options = [{ value: "", label: "No label" }, ...names.map((n) => ({ value: n, label: n })), { value: ADD_LABEL, label: "Add new label..." }];
  select.replaceChildren(...options.map((o) => Global.el("option", { value: o.value, text: o.label })));
  select.value = current || "";
}

// Adds a label to the person's own list; a name they already have (any
// capitalisation) is reused rather than refused. Resolves with the name to
// use, or null if it couldn't be added (the error is shown).
async function addLabel(name) {
  const existing = linkLabels.find((n) => n.toLowerCase() === name.toLowerCase());
  if (existing) return existing;
  try {
    const created = await Global.fetchJSON(LINK_LABELS_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    linkLabels.push(created.name);
    return created.name;
  } catch (err) {
    Global.showMessage(err.message, "error");
    return null;
  }
}

function buildLinksEditor(plan, { queue, onSaved }) {
  const wrap = Global.el("div", { class: "links-editor" });
  const rows = Global.el("div", { class: "link-rows" });
  const refreshers = []; // redraw every row's label choices after one is added
  const signatureOf = (links) => JSON.stringify(links.map((l) => [l.label || null, l.url]));
  let saved = signatureOf(plan.links || []);

  // What the rows hold now, in order. A row with no address yet is just a
  // place to type, not a link.
  function collect() {
    return [...rows.querySelectorAll(":scope > .link-row")]
      .map((row) => ({ label: row._link.label || null, url: row._link.url.trim() }))
      .filter((l) => l.url);
  }

  // Saves what the rows hold; throws (for the caller to show) if it can't.
  async function save() {
    const links = collect();
    if (links.some((l) => !WEB_ADDRESS.test(l.url))) throw new Error(NOT_A_WEB_ADDRESS);
    if (signatureOf(links) === saved) return;
    await queue.run(async () => {
      const updated = await Global.fetchJSON(`${API_BASE}/${plan.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ links }),
      });
      plan.links = updated.links;
      plan.url = updated.url;
      // A different primary link voids the preview fetched for the old one.
      plan.scrape_status = updated.scrape_status;
      plan.scraped_title = updated.scraped_title;
      plan.scraped_description = updated.scraped_description;
      plan.scraped_image_url = updated.scraped_image_url;
      plan.scrape_error = updated.scrape_error;
      saved = signatureOf(updated.links);
      onSaved();
    });
  }

  async function saveAndShowErrors() {
    try {
      await save();
    } catch (err) {
      Global.showMessage(err.message, "error");
    }
  }

  function rowElement(link) {
    const row = Global.el("div", { class: "link-row" });
    row._link = { label: link.label || "", url: link.url || "" };
    const handle = Global.el("span", { class: "link-drag-handle", "aria-label": "Drag to reorder", text: "⋮⋮" });
    const removeBtn = Global.el("button", { type: "button", class: "link-remove", "aria-label": "Remove link", "data-btn-icon": "x", text: "×" });

    const select = Global.el("select", { class: "link-label", "aria-label": "What this link is" });
    fillLabelOptions(select, row._link.label);
    refreshers.push(() => fillLabelOptions(select, row._link.label));
    const urlInput = Global.el("input", { type: "url", class: "link-url", placeholder: "https://...", maxlength: "2000", "aria-label": "Link address" });
    urlInput.value = row._link.url;
    select.addEventListener("change", () => {
      if (select.value !== ADD_LABEL) {
        row._link.label = select.value;
        saveAndShowErrors();
        return;
      }
      Global.askForName(
        select,
        { placeholder: "New label", formClass: "link-new-label-form", inputClass: "link-new-label", cancelClass: "link-cancel", submit: addLabel },
        async (name) => {
          if (!name) {
            select.value = row._link.label;
            return;
          }
          refreshers.forEach((fn) => fn());
          row._link.label = name;
          select.value = name;
          await saveAndShowErrors();
        }
      );
    });
    urlInput.addEventListener("change", () => {
      row._link.url = urlInput.value.trim();
      saveAndShowErrors();
    });
    urlInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        urlInput.blur();
      }
    });
    row._focusUrl = () => urlInput.focus();
    // Opens the link; shown only while the box holds a real web address.
    const openLink = Global.el("a", { class: "link-open", target: "_blank", rel: "noopener noreferrer", title: "Open this link", "aria-label": "Open this link" }, [
      Global.el("span", { class: "btn-icon", "data-icon": "external", "aria-hidden": "true" }),
    ]);
    if (typeof applyIcons === "function") applyIcons(openLink);
    const showOpen = () => {
      const address = urlInput.value.trim();
      const ok = WEB_ADDRESS.test(address);
      if (ok) openLink.setAttribute("href", address);
      else openLink.removeAttribute("href");
      openLink.classList.toggle("hidden", !ok);
    };
    showOpen();
    urlInput.addEventListener("input", showOpen);
    row.append(handle, select, openLink, urlInput, removeBtn);

    removeBtn.addEventListener("click", async () => {
      const next = row.nextSibling;
      row.remove();
      try {
        await save();
      } catch (err) {
        rows.insertBefore(row, next);
        Global.showMessage(err.message, "error");
      }
    });
    return row;
  }

  for (const link of plan.links || []) rows.appendChild(rowElement(link));

  const addBtn = Global.el("button", {
    type: "button",
    class: "link-add",
    "data-btn-icon": "plus",
    text: "+ Add link",
    onclick: () => {
      const row = rowElement({ label: "", url: "" });
      rows.appendChild(row);
      row._focusUrl();
    },
  });

  if (typeof Sortable !== "undefined") {
    Sortable.create(rows, {
      handle: ".link-drag-handle",
      draggable: ".link-row",
      animation: 150,
      forceFallback: true,
      onEnd(evt) {
        if (evt.oldIndex !== evt.newIndex) saveAndShowErrors();
      },
    });
  }

  wrap.append(rows, addBtn);
  return wrap;
}

function buildTripsSection(card, plan) {
  const section = Global.el("div", { class: "trips-section" });
  section.appendChild(Global.el("label", { text: "Trips" }));

  const links = linksForPlan(plan.id);
  if (links.length) {
    const list = Global.el("ul", { class: "trips-link-list" });
    for (const link of links) {
      const where = link.trip_id
        ? Global.el("a", { href: `${tripsUrl}/trip.html?id=${link.trip_id}`, target: "_blank", rel: "noopener", text: link.trip_location })
        : Global.el("a", { href: `${tripsUrl}/activities.html`, target: "_blank", rel: "noopener", text: "Activities (no trip yet)" });
      const status = link.done ? " · done" : link.archived ? " · archived" : "";
      list.appendChild(Global.el("li", {}, [where, status]));
    }
    section.appendChild(list);
  }

  const tripSelect = Global.el("select");
  tripSelect.appendChild(Global.el("option", { value: "", text: "— No trip, just an activity —" }));
  for (const trip of trips) {
    tripSelect.appendChild(Global.el("option", { value: String(trip.id), text: trip.location }));
  }

  const sendBtn = Global.el("button", {
    type: "button",
    class: "secondary-btn",
    text: "Send to trips",
    onclick: async () => {
      sendBtn.disabled = true;
      try {
        const result = await Global.fetchJSON(`${TRIPS_LINK_API}/send`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ plan_id: plan.id, trip_id: tripSelect.value ? Number(tripSelect.value) : null }),
        });
        const where = tripSelect.value ? tripSelect.selectedOptions[0].text : "trips as an activity";
        Global.showMessage(
          result.created ? `Sent "${plan.name}" to ${where}.` : `"${plan.name}" is already on ${where}.`,
          result.created ? "success" : "error"
        );
        await loadTripsLink();
        card.replaceWith(planCardElement(plan, { expanded: true }));
      } catch (err) {
        Global.showMessage(err.message, "error");
        sendBtn.disabled = false;
      }
    },
  });

  section.appendChild(Global.el("div", { class: "trips-send-row" }, [tripSelect, sendBtn]));
  return section;
}

// What the import read off the source post: where the caption says the
// place is, and the caption itself (collapsed - they can be long).
function buildCaptionSection(card, plan) {
  const check = locationCheck(plan);
  const parsed = parsedLocationLabel(plan);
  let text;
  if (!plan.caption) text = "Not re-checked yet - re-import this collection with Re-check posts already imported.";
  else if (!parsed) text = "The caption doesn't say where this is.";
  else if (check === "different") text = `The caption suggests ${parsed} - not ${plan.location.name}.`;
  else text = `The caption suggests ${parsed}.`;

  const section = Global.el("div", { class: "caption-section" }, [
    Global.el("label", { text: "From the Instagram post" }),
    Global.el("p", { class: "caption-parsed" + (check === "different" ? " caption-parsed-warning" : ""), text }),
  ]);
  if (check === "different") section.appendChild(buildMoveRow(card, plan));
  if (plan.caption) {
    section.appendChild(
      Global.el("details", { class: "caption-original" }, [
        Global.el("summary", { text: "Original caption" }),
        Global.el("p", { text: plan.caption }),
      ])
    );
  }
  return section;
}

// One-click re-tag for a plan whose caption puts it somewhere else: a
// button per existing location at that spot, or a pointer to Settings when
// there isn't one yet (locations are only ever created there).
function buildMoveRow(card, plan) {
  const matches = locationsMatchingParsed(plan);
  if (!matches.length) {
    return Global.el("p", { class: "caption-move-hint" }, [
      `No location for ${parsedLocationLabel(plan)} yet - `,
      Global.el("a", { href: "/settings.html", text: "add one in Settings" }),
      " and a Move button will appear here.",
    ]);
  }
  return Global.el(
    "div",
    { class: "caption-move-row" },
    matches.map((loc) =>
      Global.el("button", {
        type: "button",
        class: "secondary-btn",
        text: `Move to ${loc.name}`,
        onclick: async (e) => {
          e.target.disabled = true;
          try {
            const updated = await Global.fetchJSON(`${API_BASE}/${plan.id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ location_id: loc.id }),
            });
            allPlans = allPlans.map((p) => (p.id === updated.id ? updated : p));
            Global.showMessage(`Moved "${plan.name}" to ${loc.name}.`, "success");
            initFilters(); // the location filter's options may have changed
            card.replaceWith(planCardElement(updated, { expanded: true }));
            updatePlanCounts();
          } catch (err) {
            e.target.disabled = false;
            Global.showMessage(err.message, "error");
          }
        },
      })
    )
  );
}

function buildScrapeSection(card, plan) {
  const section = Global.el("div", { class: "scrape-section" });

  const scrapeBtn = Global.el("button", {
    type: "button",
    class: "scrape-btn",
    text: plan.scrape_status === "not_started" ? "Fetch preview" : "Re-fetch preview",
    onclick: async (e) => {
      e.target.disabled = true;
      e.target.textContent = "Fetching...";
      try {
        const updated = await Global.fetchJSON(`${API_BASE}/${plan.id}/scrape`, { method: "POST" });
        card.replaceWith(planCardElement(updated, { expanded: true }));
      } catch (err) {
        e.target.disabled = false;
        e.target.textContent = "Fetch preview";
        Global.showMessage(`Preview fetch failed: ${err.message}`, "error");
      }
    },
  });
  section.appendChild(scrapeBtn);
  section.appendChild(renderScrapeStatus(plan));
  return section;
}

function renderScrapeStatus(plan) {
  if (plan.scrape_status === "success") {
    const preview = Global.el("div", { class: "scrape-preview" });
    if (plan.scraped_image_url) {
      preview.appendChild(Global.el("img", { src: plan.scraped_image_url, class: "scrape-image", alt: "" }));
    }
    const textWrap = Global.el("div", { class: "scrape-text" });
    if (plan.scraped_title) textWrap.appendChild(Global.el("div", { class: "scrape-title", text: plan.scraped_title }));
    if (plan.scraped_description) textWrap.appendChild(Global.el("div", { class: "scrape-description", text: plan.scraped_description }));
    preview.appendChild(textWrap);
    return preview;
  }
  if (plan.scrape_status === "failed") {
    return Global.el("div", { class: "scrape-note scrape-error", text: `Preview fetch failed: ${plan.scrape_error || "unknown error"}` });
  }
  if (plan.scrape_status === "unsupported") {
    return Global.el("div", { class: "scrape-note", text: "No scraper available for this URL yet." });
  }
  return Global.el("div", { class: "scrape-note", text: "" });
}

function initAddPlanForm() {
  const form = document.getElementById("new-plan-form");
  const showBtn = document.getElementById("show-add-plan");
  const cancelBtn = document.getElementById("cancel-add-plan");

  showBtn.addEventListener("click", () => {
    form.classList.remove("hidden");
    showBtn.classList.add("hidden");
    document.getElementById("new-name").focus();
  });

  cancelBtn.addEventListener("click", () => {
    form.reset();
    document.getElementById("new-location")._locationId = "";
    form.classList.add("hidden");
    showBtn.classList.remove("hidden");
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = form.name.value.trim();
    if (!name) return;
    const payload = {
      name,
      description: form.description.value.trim() || null,
      links: form.url.value.trim() ? [{ label: null, url: form.url.value.trim() }] : [],
      event_date: Global.dateInputToISO(form.event_date.value),
      location_id: locationSelectValue(form.location_id),
    };
    try {
      await Global.fetchJSON(API_BASE, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      form.reset();
      document.getElementById("new-location")._locationId = "";
      form.classList.add("hidden");
      showBtn.classList.remove("hidden");
      Global.showMessage(`Added "${name}".`, "success");
      loadPlans();
    } catch (err) {
      Global.showMessage(err.message, "error");
    }
  });
}

initAddPlanForm();
initSearch();
document.getElementById("export-plans").addEventListener("click", exportPlans);
Global.withLoading(
  document.getElementById("plans-list"),
  Promise.all([loadLocations(), loadTripsLink(), loadLinkLabels()]).then(loadPlans)
).catch((err) => console.error("Failed to load plans", err));
