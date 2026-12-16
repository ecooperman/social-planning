"""Several labelled links on a plan (an info page, a reservations page...) and each person's own list of link labels:
the lists app's links feature, for plans."""


def links_of(plan):
    return [(link["label"], link["url"]) for link in plan["links"]]


def test_a_plan_keeps_its_links_in_order_and_the_first_is_its_url(client):
    made = client.post("/api/plans", json={"name": "A play", "links": [
        {"label": "Info", "url": "https://theatre.example.com/play"},
        {"label": "  Tickets ", "url": " https://tickets.example.com/play "},
        {"url": "https://reviews.example.com/play"},
    ]})
    assert made.status_code == 200, made.text
    body = made.json()
    assert links_of(body) == [("Info", "https://theatre.example.com/play"), ("Tickets", "https://tickets.example.com/play"), (None, "https://reviews.example.com/play")]
    assert body["url"] == "https://theatre.example.com/play"  # what trip-planning and older callers read
    assert links_of(client.get(f"/api/plans/{body['id']}").json()) == links_of(body)


def test_the_older_single_url_still_works_when_adding_a_plan(client):
    body = client.post("/api/plans", json={"name": "Old style", "url": "https://example.com/old"}).json()
    assert links_of(body) == [(None, "https://example.com/old")] and body["url"] == "https://example.com/old"
    assert client.post("/api/plans", json={"name": "None"}).json()["links"] == []


def test_sending_links_replaces_them_an_empty_list_clears_them_and_leaving_them_out_keeps_them(client):
    plan = client.post("/api/plans", json={"name": "P", "links": [{"url": "https://a.example.com/"}]}).json()
    got = client.patch(f"/api/plans/{plan['id']}", json={"links": [{"label": "Menu", "url": "https://b.example.com/"}, {"url": "https://a.example.com/"}]}).json()
    assert links_of(got) == [("Menu", "https://b.example.com/"), (None, "https://a.example.com/")]
    assert links_of(client.patch(f"/api/plans/{plan['id']}", json={"name": "Renamed"}).json()) == links_of(got)
    cleared = client.patch(f"/api/plans/{plan['id']}", json={"links": []}).json()
    assert cleared["links"] == [] and cleared["url"] is None


def test_only_web_addresses_and_at_most_twenty_links(client):
    for bad in ("javascript:alert(1)", "mailto:a@example.com", "example.com", "https://"):
        assert client.post("/api/plans", json={"name": "x", "links": [{"url": bad}]}).status_code == 422
        assert client.post("/api/plans", json={"name": "x", "url": bad}).status_code == 422
    plan = client.post("/api/plans", json={"name": "x"}).json()
    assert client.patch(f"/api/plans/{plan['id']}", json={"links": [{"url": "ftp://x.example.com"}]}).status_code == 422
    many = [{"url": f"https://example.com/{n}"} for n in range(21)]
    assert client.patch(f"/api/plans/{plan['id']}", json={"links": many}).status_code == 422
    assert client.patch(f"/api/plans/{plan['id']}", json={"links": many[:20]}).status_code == 200
    assert client.post("/api/plans", json={"name": "x", "links": [{"label": "L" * 41, "url": "https://example.com"}]}).status_code == 422


def test_a_new_primary_link_clears_the_preview_but_other_changes_keep_it(client, db, Plan):
    from app import crud, models

    plan = client.post("/api/plans", json={"name": "P", "links": [{"url": "https://a.example.com/"}]}).json()
    crud.save_scrape_result(db, plan["id"], models.ScrapeStatus.success, title="Fetched")
    kept = client.patch(f"/api/plans/{plan['id']}", json={"links": [{"label": "Info", "url": "https://a.example.com/"}, {"url": "https://b.example.com/"}]}).json()
    assert kept["scrape_status"] == "success" and kept["scraped_title"] == "Fetched"
    moved = client.patch(f"/api/plans/{plan['id']}", json={"links": [{"url": "https://b.example.com/"}, {"url": "https://a.example.com/"}]}).json()
    assert moved["scrape_status"] == "not_started" and moved["scraped_title"] is None


def test_deleting_a_plan_deletes_its_links(client, db):
    from app import models
    from shared_python import owned

    plan = client.post("/api/plans", json={"name": "P", "links": [{"url": "https://a.example.com/"}, {"url": "https://b.example.com/"}]}).json()
    assert client.delete(f"/api/plans/{plan['id']}").status_code == 200
    with owned.unscoped():
        from app.database import SessionLocal

        with SessionLocal() as s:
            assert s.query(models.PlanLink).count() == 0


def test_the_instagram_check_finds_a_post_among_any_of_a_plans_links(client, db):
    from app import crud

    plan = client.post("/api/plans", json={"name": "P", "links": [{"label": "Info", "url": "https://site.example.com/"}, {"url": "https://www.instagram.com/p/abc/"}]}).json()
    assert "https://www.instagram.com/p/abc/" in crud.get_plan_urls(db)
    assert [p.id for p in crud.get_plans_by_url(db, "https://www.instagram.com/p/abc/")] == [plan["id"]]


# --- link labels ---------------------------------------------------------------------------------------------------------


def test_link_labels_are_added_in_order_renamed_reordered_and_deleted(client):
    info = client.post("/api/link-labels", json={"name": " Info "}).json()
    tickets = client.post("/api/link-labels", json={"name": "Tickets"}).json()
    assert info["name"] == "Info"
    assert [l["name"] for l in client.get("/api/link-labels").json()] == ["Info", "Tickets"]
    assert client.post("/api/link-labels", json={"name": "tickets"}).status_code == 409  # one spelling, any capitalisation
    assert client.patch(f"/api/link-labels/{info['id']}", json={"name": "TICKETS"}).status_code == 409
    assert client.patch(f"/api/link-labels/{info['id']}", json={"name": "Details"}).json()["name"] == "Details"
    reordered = client.post("/api/link-labels/reorder", json={"ordered_ids": [tickets["id"], 999, info["id"]]}).json()
    assert [l["name"] for l in reordered] == ["Tickets", "Details"]
    assert client.delete(f"/api/link-labels/{tickets['id']}").status_code == 200
    assert [l["name"] for l in client.get("/api/link-labels").json()] == ["Details"]
    assert client.delete(f"/api/link-labels/{tickets['id']}").status_code == 404
    assert client.patch("/api/link-labels/999", json={"name": "x"}).status_code == 404
    assert client.post("/api/link-labels", json={"name": ""}).status_code == 422


def test_renaming_or_deleting_a_label_leaves_the_links_that_use_it_alone(client):
    label = client.post("/api/link-labels", json={"name": "Tickets"}).json()
    plan = client.post("/api/plans", json={"name": "P", "links": [{"label": "Tickets", "url": "https://t.example.com/"}]}).json()
    client.patch(f"/api/link-labels/{label['id']}", json={"name": "Seats"})
    assert links_of(client.get(f"/api/plans/{plan['id']}").json()) == [("Tickets", "https://t.example.com/")]
    client.delete(f"/api/link-labels/{label['id']}")
    assert links_of(client.get(f"/api/plans/{plan['id']}").json()) == [("Tickets", "https://t.example.com/")]


def test_the_link_labels_page_is_served_and_in_the_menu(client):
    page = client.get("/link-labels.html")
    assert page.status_code == 200 and "link-labels.js" in page.text
    from pathlib import Path

    nav = (Path(__file__).resolve().parent.parent / "static" / "nav.js").read_text()
    assert '"/link-labels.html"' in nav
