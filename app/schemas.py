from datetime import datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .models import ScrapeStatus


class Country(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str


class Region(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    country_id: int


class City(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    country_id: int
    region_id: Optional[int] = None


class Rename(BaseModel):
    name: str


# The fields that say where a location is. Each level is either an existing
# record (*_id) or a name to find-or-create under the level above (new_*) -
# which is how the location form's "+ New country/state/city" options and
# the Google lookup both save in one request. See crud.resolve_place.
PLACE_FIELDS = ("country_id", "new_country", "region_id", "new_region", "city_id", "new_city")


class LocationSave(BaseModel):
    name: str
    country_id: Optional[int] = None
    new_country: Optional[str] = None
    region_id: Optional[int] = None
    new_region: Optional[str] = None
    city_id: Optional[int] = None
    new_city: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    place_id: Optional[str] = None


class LocationCreate(LocationSave):
    pass


class LocationUpdate(LocationSave):
    # Everything optional on update; sending any of PLACE_FIELDS re-resolves
    # the whole country/region/city set from what was sent.
    name: Optional[str] = None


class Location(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    country_id: Optional[int] = None
    region_id: Optional[int] = None
    city_id: Optional[int] = None
    country: Optional[Country] = None
    region: Optional[Region] = None
    city: Optional[City] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    place_id: Optional[str] = None


class PlaceSuggestion(BaseModel):
    """One autocomplete result from the Google place lookup - just enough
    to show in a list; picking one fetches the full details."""

    place_id: str
    label: str


class PlaceDetails(BaseModel):
    """A looked-up place, shaped like the location form it fills in. The
    *_id fields are the existing country/region/city records the names
    matched (ignoring case), if any - the form selects those, and offers
    the rest as "+ New" prefilled with the name."""

    place_id: str
    name: str
    city: Optional[str] = None
    region: Optional[str] = None
    country: Optional[str] = None
    country_id: Optional[int] = None
    region_id: Optional[int] = None
    city_id: Optional[int] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None


MAX_LINKS_PER_PLAN = 20
NOT_A_WEB_ADDRESS = "A link must be a web address starting with http:// or https://"


def _web_address(value: str) -> str:
    value = value.strip()
    # Only web pages: these end up as clickable addresses, so javascript: and the like are refused outright.
    if not value.lower().startswith(("http://", "https://")) or len(value) <= len("https://"):
        raise ValueError(NOT_A_WEB_ADDRESS)
    return value


class PlanLinkIn(BaseModel):
    """A link as it is sent: what it is (optional) and where it goes."""

    label: Optional[str] = Field(default=None, max_length=40)
    url: str = Field(max_length=2000)

    @field_validator("label")
    @classmethod
    def _clean_label(cls, value):
        value = (value or "").strip()
        return value or None

    @field_validator("url")
    @classmethod
    def _web_address_only(cls, value):
        return _web_address(value)


class PlanLink(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    label: Optional[str] = None
    url: str


class PlanBase(BaseModel):
    name: str
    description: Optional[str] = None
    event_date: Optional[datetime] = None
    location_id: Optional[int] = None


class PlanCreate(PlanBase):
    links: List[PlanLinkIn] = Field(default_factory=list, max_length=MAX_LINKS_PER_PLAN)
    # The older single address: still accepted, and becomes the first (unlabelled) link when `links` is empty.
    url: Optional[str] = Field(default=None, max_length=2000)

    @field_validator("url")
    @classmethod
    def _url_web_address_only(cls, value):
        value = (value or "").strip()
        return _web_address(value) if value else None


class PlanUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    # The whole set of links, in order: sending it replaces what the plan has (an empty list clears them); leaving it
    # out changes nothing.
    links: Optional[List[PlanLinkIn]] = Field(default=None, max_length=MAX_LINKS_PER_PLAN)
    event_date: Optional[datetime] = None
    location_id: Optional[int] = None


class Plan(PlanBase):
    model_config = ConfigDict(from_attributes=True)

    id: int
    links: List[PlanLink] = []
    # The first link's address (null if there are none): what older callers knew as the plan's one url. Read-only.
    url: Optional[str] = None
    location: Optional[Location] = None
    imported: bool = False
    caption: Optional[str] = None
    parsed_city: Optional[str] = None
    parsed_region: Optional[str] = None
    parsed_country: Optional[str] = None
    scrape_status: ScrapeStatus
    scraped_title: Optional[str] = None
    scraped_description: Optional[str] = None
    scraped_image_url: Optional[str] = None
    scraped_at: Optional[datetime] = None
    scrape_error: Optional[str] = None
    created_at: datetime
    updated_at: datetime


# ---------------------------------------------------------------------------
# Instagram import (see routers/instagram_import.py)
# ---------------------------------------------------------------------------


class InstagramPost(BaseModel):
    """One saved post as read from a collection's grid page by the
    web-capture extension - just what's passively present in the page the
    human is already looking at, no extra navigation."""

    permalink: str
    caption: str
    thumbnail_url: Optional[str] = None


class InstagramImportRequest(BaseModel):
    posts: List[InstagramPost]
    # One location for the whole batch (a collection is usually one place),
    # picked from the managed list - optional, plans can be tagged later.
    location_id: Optional[int] = None
    # Re-read posts that already have plans instead of skipping them,
    # refreshing their saved caption and parsed location - never creates
    # plans for them. How plans imported before those fields existed get
    # filled in.
    recheck_existing: bool = False


class InstagramImportResult(BaseModel):
    posts_processed: int
    # Captions Claude found no visitable place in.
    posts_skipped: int
    # Posts that already have plans from an earlier import of this
    # collection - not re-sent to Claude, so re-importing a growing
    # collection only pays for the new posts.
    posts_already_imported: int
    plans_created: int
    created_names: List[str]
    # With recheck_existing: already-imported posts re-read, and how many of
    # their plans got a refreshed parsed location.
    posts_rechecked: int = 0
    plans_updated: int = 0


class Me(BaseModel):
    """Who is signed in (GET /api/me). `is_admin` marks an administrator, the only one offered what costs money or acts
    as the administrator: `can_use` says which, so the pages hide the rest."""

    id: int
    email: str
    is_admin: bool
    can_use: dict
    logout_url: Optional[str] = None


class UserOut(BaseModel):
    id: int
    email: str
    status: str
    is_admin: bool = False


class UserAdd(BaseModel):
    email: str = Field(min_length=3, max_length=254)


class UserStatus(BaseModel):
    status: Literal["active", "removed"]


# ---------------------------------------------------------------------------
# Link labels: a person's own choices for labelling a plan's links
# ---------------------------------------------------------------------------


class LinkLabelCreate(BaseModel):
    name: str = Field(min_length=1, max_length=40)


class LinkLabelUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=40)


class LinkLabel(LinkLabelCreate):
    model_config = ConfigDict(from_attributes=True)

    id: int
    sort_order: int


class LinkLabelReorderRequest(BaseModel):
    # The full new order as label ids; the server resequences everyone.
    ordered_ids: List[int]
