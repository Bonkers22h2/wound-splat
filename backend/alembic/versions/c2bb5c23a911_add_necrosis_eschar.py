"""Store necrosis/eschar percentage when supported by the tissue model."""

import sqlalchemy as sa
from alembic import op

revision = "c2bb5c23a911"
down_revision = "e9159b4c2e20"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("tissue_results", sa.Column("necrosis_eschar_percent", sa.Float(), nullable=True))


def downgrade():
    with op.batch_alter_table("tissue_results") as batch:
        batch.drop_column("necrosis_eschar_percent")
