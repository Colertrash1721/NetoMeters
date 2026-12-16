from datetime import datetime, timedelta, timezone
from alembic import op
import sqlalchemy as sa

revision = "0006"
down_revision = "0005"


def upgrade():
    with op.batch_alter_table("meters") as batch:
        batch.add_column(sa.Column("assignee_id", sa.String(36)))
        batch.create_foreign_key("fk_meter_assignee", "users", ["assignee_id"], ["id"], ondelete="SET NULL")
    # Do not reactivate commands that expired under the previous policy.
    db = op.get_bind()
    gas = sa.Table("gas_queries", sa.MetaData(), autoload_with=db)
    now = datetime.now(timezone.utc)
    for row in db.execute(sa.select(gas).where(gas.c.sent_at.is_(None))).mappings().all():
        result = row["result"] or {}
        age = timedelta(minutes=15) if row["kind"] == "credit" else timedelta(days=1)
        created = row["created_at"]
        if not created.tzinfo:
            created = created.replace(tzinfo=timezone.utc)
        if created <= now - age and result.get("state", "waiting") == "waiting":
            db.execute(gas.update().where(gas.c.id == row["id"]).values(result=dict(result, state="expired")))


def downgrade():
    with op.batch_alter_table("meters") as batch:
        batch.drop_constraint("fk_meter_assignee", type_="foreignkey")
        batch.drop_column("assignee_id")
