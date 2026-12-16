from alembic import op
import sqlalchemy as sa

revision = "0004"
down_revision = "0003"


def upgrade():
    op.add_column("meters", sa.Column("last_report_at", sa.DateTime(timezone=True)))
    op.add_column("meters", sa.Column("gas_status", sa.Integer))
    op.add_column("meters", sa.Column("gas_alarm", sa.Integer))
    # Before this revision last_seen was only set by measurement reports.
    op.execute("UPDATE meters SET last_report_at = last_seen WHERE last_seen IS NOT NULL")


def downgrade():
    with op.batch_alter_table("meters") as table:
        for name in ("gas_alarm", "gas_status", "last_report_at"):
            table.drop_column(name)
