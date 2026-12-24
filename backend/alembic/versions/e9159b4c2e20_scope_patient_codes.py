"""Scope patient identifiers to their owning clinician."""
from alembic import op
import sqlalchemy as sa

revision = "e9159b4c2e20"
down_revision = "d44e22f974ab"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    unique = next(c for c in sa.inspect(bind).get_unique_constraints("patients")
                  if c["column_names"] == ["patient_code"])
    convention = {"uq": "uq_%(table_name)s_%(column_0_name)s"}
    with op.batch_alter_table("patients", naming_convention=convention) as batch:
        batch.drop_constraint(unique["name"] or "uq_patients_patient_code", type_="unique")
        batch.add_column(sa.Column("owner_scope", sa.String(), nullable=True))
        batch.create_unique_constraint("uq_patients_owner_scope_patient_code", ["owner_scope", "patient_code"])
    op.execute("UPDATE patients SET owner_scope = (SELECT doctor_id FROM patient_ownership WHERE patient_id = patients.id)")
    op.create_index("ix_email_auth_rate_limits_expires_at", "email_auth_rate_limits", ["expires_at"])


def downgrade():
    bind = op.get_bind()
    duplicates = bind.execute(sa.text("SELECT patient_code FROM patients GROUP BY patient_code HAVING COUNT(*) > 1 LIMIT 1")).first()
    if duplicates:
        raise RuntimeError("Cannot downgrade while patient codes are shared by different owners.")
    op.drop_index("ix_email_auth_rate_limits_expires_at", table_name="email_auth_rate_limits")
    with op.batch_alter_table("patients") as batch:
        batch.drop_constraint("uq_patients_owner_scope_patient_code", type_="unique")
        batch.drop_column("owner_scope")
        batch.create_unique_constraint("uq_patients_patient_code", ["patient_code"])
