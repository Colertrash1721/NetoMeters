from alembic import op

revision = "0003"
down_revision = "0002"
tables = ("meters", "meter_readings", "alerts", "report_activity")


def upgrade():
    if op.get_bind().dialect.name != "postgresql":
        return
    op.execute("""
        CREATE FUNCTION nm_change_notify() RETURNS trigger LANGUAGE plpgsql AS $$
        DECLARE tenant text;
        BEGIN
            IF TG_TABLE_NAME IN ('meters', 'report_activity') THEN
                tenant := NEW.company_id;
            ELSE
                SELECT company_id INTO tenant FROM meters WHERE id = NEW.meter_id;
            END IF;
            IF tenant IS NOT NULL THEN
                PERFORM pg_notify('nm_change', tenant);
            END IF;
            RETURN NEW;
        END;
        $$
    """)
    for table in tables:
        op.execute(f"CREATE TRIGGER nm_change AFTER INSERT OR UPDATE ON {table} "
                   "FOR EACH ROW EXECUTE FUNCTION nm_change_notify()")


def downgrade():
    if op.get_bind().dialect.name != "postgresql":
        return
    for table in tables:
        op.execute(f"DROP TRIGGER nm_change ON {table}")
    op.execute("DROP FUNCTION nm_change_notify()")
