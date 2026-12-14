from alembic import op
import sqlalchemy as sa

revision = "0002"
down_revision = "0001"


def upgrade():
    with op.batch_alter_table("alerts") as table:
        table.add_column(sa.Column("rule_id", sa.String(36)))
        table.create_foreign_key("fk_alert_rule", "alert_rules", ["rule_id"], ["id"], ondelete="SET NULL")
        table.create_index("ix_alerts_rule_id", ["rule_id"])


def downgrade():
    with op.batch_alter_table("alerts") as table:
        table.drop_index("ix_alerts_rule_id")
        table.drop_constraint("fk_alert_rule", type_="foreignkey")
        table.drop_column("rule_id")
