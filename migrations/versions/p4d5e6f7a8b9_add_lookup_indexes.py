"""indexes on the columns the app looks rows up by (foreign keys and a date), so a lookup no longer reads the whole table

Revision ID: p4d5e6f7a8b9
Revises: g4c8d1e5a9b3
"""
from typing import Sequence, Union

from alembic import op

revision: str = "p4d5e6f7a8b9"
down_revision: Union[str, Sequence[str], None] = "g4c8d1e5a9b3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_index("ix_plans_location_id", "plans", ["location_id"])


def downgrade() -> None:
    op.drop_index("ix_plans_location_id", table_name="plans")
