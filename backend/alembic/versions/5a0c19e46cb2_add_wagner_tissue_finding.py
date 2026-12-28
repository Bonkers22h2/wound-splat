"""Store the necrosis/eschar percentage from the Wagner photo estimate."""

from alembic import op
import sqlalchemy as sa


revision = "5a0c19e46cb2"
down_revision = "fe8ad517a734"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("scans", sa.Column("wagner_necrosis_eschar_percent", sa.Float(), nullable=True))


def downgrade():
    with op.batch_alter_table("scans") as batch:
        batch.drop_column("wagner_necrosis_eschar_percent")
