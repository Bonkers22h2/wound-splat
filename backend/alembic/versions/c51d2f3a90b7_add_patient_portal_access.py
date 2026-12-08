"""add patient portal access codes and sessions

Revision ID: c51d2f3a90b7
Revises: b74e9c2a61f3
Create Date: 2026-12-08 12:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "c51d2f3a90b7"
down_revision: Union[str, Sequence[str], None] = "b74e9c2a61f3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "patient_access_codes",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("patient_id", sa.String(), nullable=False),
        sa.Column("token_hash", sa.String(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("redeemed_at", sa.DateTime(), nullable=True),
        sa.Column("revoked_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["patient_id"], ["patients.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_patient_access_codes_patient_id",
        "patient_access_codes",
        ["patient_id"],
    )
    op.create_index(
        "ix_patient_access_codes_token_hash",
        "patient_access_codes",
        ["token_hash"],
        unique=True,
    )

    op.create_table(
        "patient_portal_sessions",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("patient_id", sa.String(), nullable=False),
        sa.Column("token_hash", sa.String(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("revoked_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["patient_id"], ["patients.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_patient_portal_sessions_patient_id",
        "patient_portal_sessions",
        ["patient_id"],
    )
    op.create_index(
        "ix_patient_portal_sessions_token_hash",
        "patient_portal_sessions",
        ["token_hash"],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index("ix_patient_portal_sessions_token_hash", table_name="patient_portal_sessions")
    op.drop_index("ix_patient_portal_sessions_patient_id", table_name="patient_portal_sessions")
    op.drop_table("patient_portal_sessions")
    op.drop_index("ix_patient_access_codes_token_hash", table_name="patient_access_codes")
    op.drop_index("ix_patient_access_codes_patient_id", table_name="patient_access_codes")
    op.drop_table("patient_access_codes")
