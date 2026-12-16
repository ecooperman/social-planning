"""several labelled links per plan, and a per-person list of link labels (the lists app's feature)

A plan used to have one `url`. It now has any number of links (`plan_links`: address, optional label, position), the
first being the primary one, and each person keeps a private list of labels (`link_labels`) to pick from. Both are
owned tables (owner_id). Every existing url becomes the first (unlabelled) link of its plan, owned by the plan's
owner, and the old column is dropped. Only web addresses are kept: a leading http:// or https:// stays as it is, an
address with no scheme at all gets https:// in front of it, and anything else (javascript:, mailto:, ...) is left
behind - these links are put into pages as clickable addresses.

Downgrading puts each plan's first link back into `url` (the rest are lost).

Revision ID: q7e2a9c4b1d6
Revises: p4d5e6f7a8b9
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "q7e2a9c4b1d6"
down_revision: Union[str, Sequence[str], None] = "p4d5e6f7a8b9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _web_address(url):
    """The address as a web link, or None if it isn't one."""
    url = (url or "").strip()
    if not url:
        return None
    lowered = url.lower()
    if lowered.startswith("http://") or lowered.startswith("https://"):
        return url
    if ":" not in url:
        return "https://" + url
    return None


def upgrade() -> None:
    op.create_table(
        "link_labels",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("owner_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("owner_id", "name", name="uq_link_labels_owner_id_name"),
    )
    op.create_index("ix_link_labels_owner_id", "link_labels", ["owner_id"])
    plan_links = op.create_table(
        "plan_links",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("owner_id", sa.Integer(), nullable=False),
        sa.Column("plan_id", sa.Integer(), nullable=False),
        sa.Column("label", sa.String(), nullable=True),
        sa.Column("url", sa.String(), nullable=False),
        sa.Column("position", sa.Integer(), server_default="0", nullable=False),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"]),
        sa.ForeignKeyConstraint(["plan_id"], ["plans.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_plan_links_owner_id", "plan_links", ["owner_id"])
    op.create_index("ix_plan_links_plan_id", "plan_links", ["plan_id"])

    rows = op.get_bind().execute(sa.text("SELECT id, owner_id, url FROM plans WHERE url IS NOT NULL")).fetchall()
    links = []
    for plan_id, owner_id, url in rows:
        address = _web_address(url)
        if address:
            links.append({"owner_id": owner_id, "plan_id": plan_id, "label": None, "url": address, "position": 0})
    if links:
        op.bulk_insert(plan_links, links)

    with op.batch_alter_table("plans") as batch_op:
        batch_op.drop_column("url")


def downgrade() -> None:
    with op.batch_alter_table("plans") as batch_op:
        batch_op.add_column(sa.Column("url", sa.String(), nullable=True))

    conn = op.get_bind()
    rows = conn.execute(sa.text("SELECT plan_id, url FROM plan_links ORDER BY plan_id, position, id")).fetchall()
    first = {}
    for plan_id, url in rows:
        first.setdefault(plan_id, url)
    for plan_id, url in first.items():
        conn.execute(sa.text("UPDATE plans SET url = :url WHERE id = :id"), {"url": url, "id": plan_id})

    op.drop_index("ix_plan_links_plan_id", table_name="plan_links")
    op.drop_index("ix_plan_links_owner_id", table_name="plan_links")
    op.drop_table("plan_links")
    op.drop_index("ix_link_labels_owner_id", table_name="link_labels")
    op.drop_table("link_labels")
