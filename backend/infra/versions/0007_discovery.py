from alembic import op
import sqlalchemy as sa

revision = "0007"
down_revision = "0006"


def upgrade():
    op.create_table("gas_discoveries",
        sa.Column("code", sa.String(14), primary_key=True),
        sa.Column("source", sa.String(45), nullable=False),
        sa.Column("last_seen", sa.DateTime(timezone=True), nullable=False),
        sa.Column("details", sa.JSON(), nullable=False),
        sa.Column("meter_id", sa.String(36), sa.ForeignKey("meters.id"), unique=True))


def downgrade():
    op.drop_table("gas_discoveries")
