"""Keep the Wagner estimate separate from the recorded clinician grade."""

import sqlalchemy as sa
from alembic import op


revision = "fe8ad517a734"
down_revision = "c2bb5c23a911"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("scans", sa.Column("wagner_estimated_grade", sa.Integer(), nullable=True))
    op.add_column("scans", sa.Column("wagner_estimate_model", sa.String(), nullable=True))
    op.add_column("scans", sa.Column("wagner_estimate_frame", sa.String(), nullable=True))
    op.add_column("scans", sa.Column("wagner_reviewed_grade", sa.Integer(), nullable=True))
    op.add_column("scans", sa.Column("wagner_reviewed_at", sa.DateTime(), nullable=True))
    with op.batch_alter_table("scans") as batch:
        batch.add_column(sa.Column("wagner_reviewed_by", sa.String(), nullable=True))
        batch.create_foreign_key("fk_scans_wagner_reviewed_by", "doctors", ["wagner_reviewed_by"], ["id"])


def downgrade():
    with op.batch_alter_table("scans") as batch:
        batch.drop_constraint("fk_scans_wagner_reviewed_by", type_="foreignkey")
        for column in ("wagner_reviewed_by", "wagner_reviewed_at", "wagner_reviewed_grade",
                       "wagner_estimate_frame", "wagner_estimate_model", "wagner_estimated_grade"):
            batch.drop_column(column)
