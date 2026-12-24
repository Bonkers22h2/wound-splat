"""Add email verification, one-time challenges, and shared rate limits."""
from alembic import op
import sqlalchemy as sa

revision = "d44e22f974ab"
down_revision = "c51d2f3a90b7"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table("verified_doctor_emails",
        sa.Column("doctor_id", sa.String, sa.ForeignKey("doctors.id"), primary_key=True),
        sa.Column("email", sa.String, nullable=False),
        sa.Column("verified_at", sa.DateTime, nullable=False))
    op.create_table("email_auth_challenges",
        sa.Column("email", sa.String, primary_key=True),
        sa.Column("purpose", sa.String, primary_key=True),
        sa.Column("code_hash", sa.String, nullable=False),
        sa.Column("expires_at", sa.DateTime, nullable=False),
        sa.Column("consumed_at", sa.DateTime, nullable=True))
    op.create_table("email_auth_rate_limits",
        sa.Column("key", sa.String, primary_key=True),
        sa.Column("count", sa.Integer, nullable=False),
        sa.Column("expires_at", sa.DateTime, nullable=False))


def downgrade():
    op.drop_table("email_auth_rate_limits")
    op.drop_table("email_auth_challenges")
    op.drop_table("verified_doctor_emails")
