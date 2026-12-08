"""add observation scope and revision history

Revision ID: b74e9c2a61f3
Revises: 9e4acff55c8d
Create Date: 2026-12-08 03:20:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "b74e9c2a61f3"
down_revision: Union[str, Sequence[str], None] = "9e4acff55c8d"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "doctor_observation_details",
        sa.Column(
            "observation_id",
            sa.String(),
            sa.ForeignKey("doctor_observations.id"),
            primary_key=True,
        ),
        sa.Column("observation_type", sa.String(), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=True),
        sa.Column("end_date", sa.Date(), nullable=True),
        sa.Column("scan_ids_json", sa.Text(), nullable=False, server_default="[]"),
    )
    op.create_table(
        "doctor_observation_revisions",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column(
            "observation_id",
            sa.String(),
            sa.ForeignKey("doctor_observations.id"),
            nullable=False,
        ),
        sa.Column(
            "doctor_id",
            sa.String(),
            sa.ForeignKey("doctors.id"),
            nullable=False,
        ),
        sa.Column("observation_text", sa.Text(), nullable=False),
        sa.Column("revised_at", sa.DateTime(), nullable=False),
    )
    op.create_index(
        "ix_doctor_observation_revisions_observation_id",
        "doctor_observation_revisions",
        ["observation_id"],
    )
    op.create_index(
        "ix_doctor_observation_revisions_doctor_id",
        "doctor_observation_revisions",
        ["doctor_id"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_doctor_observation_revisions_doctor_id",
        table_name="doctor_observation_revisions",
    )
    op.drop_index(
        "ix_doctor_observation_revisions_observation_id",
        table_name="doctor_observation_revisions",
    )
    op.drop_table("doctor_observation_revisions")
    op.drop_table("doctor_observation_details")
