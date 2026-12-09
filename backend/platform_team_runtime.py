"""Production composition boundary. Never initialize or create identities here."""
import os
from .platform_team_routes import build_team_router
from .platform_team_repository import TeamRepository
from .platform_team_auth import build_verified_team_session
from .platform_team_supabase_identity import build_supabase_team_identity
from .platform_team_session_lookup import build_session_lookup
from .platform_team_delivery import build_invitation_sender

def register_platform_team(app, *, send_email, env=None, connect=None, merchant_adapters=None, monitoring_source=None, certificate_read=None, legacy_admin=None):
    config = os.environ if env is None else env
    if config.get("LT_PLATFORM_TEAM_ENABLED") != "true":
        return False
    keys = ("LT_TEAM_AUTH_URL","LT_TEAM_AUTH_PUBLISHABLE_KEY","LT_TEAM_IDENTITY_DSN","LT_TEAM_DATABASE_DSN","LT_TEAM_PORTAL_ORIGIN")
    invitations_enabled = config.get("LT_TEAM_INVITATIONS_DISABLED") != "true"
    if any(not config.get(k) for k in keys) or (invitations_enabled and config.get("LT_TEAM_EMAIL_LINK_TRACKING_DISABLED") != "true"):
        raise RuntimeError("Team configuration incomplete")
    if config["LT_TEAM_IDENTITY_DSN"] == config["LT_TEAM_DATABASE_DSN"]:
        raise RuntimeError("Identity and membership connections must be separate")
    if connect is None:
        import psycopg2
        connect=psycopg2.connect
    def db():
        return connect(config["LT_TEAM_DATABASE_DSN"],connect_timeout=5)
    def identity_db():
        return connect(config["LT_TEAM_IDENTITY_DSN"],connect_timeout=5)
    verifier=build_supabase_team_identity(project_url=config["LT_TEAM_AUTH_URL"],
        publishable_key=config["LT_TEAM_AUTH_PUBLISHABLE_KEY"],session_is_active=build_session_lookup(identity_db))
    identity=build_verified_team_session(verify_identity=verifier,issuer=config["LT_TEAM_AUTH_URL"].rstrip("/")+"/auth/v1",audience="authenticated")
    from urllib.parse import urlsplit
    if not (config['LT_TEAM_AUTH_PUBLISHABLE_KEY'].startswith('sb_publishable_')):
        raise RuntimeError('Use a dedicated publishable identity key, never a secret key')
    origin=config["LT_TEAM_AUTH_URL"].rstrip("/")
    parsed=urlsplit(origin)
    if parsed.scheme!="https" or not parsed.hostname or not parsed.hostname.endswith(".supabase.co") or parsed.username or parsed.password or parsed.port or parsed.path or parsed.query or parsed.fragment:
        raise RuntimeError("Invalid dedicated team identity origin")
    @app.get("/api/v1/platform/team/sign-in-config")
    def sign_in_config():
        return {"auth_origin":origin,"publishable_key":config["LT_TEAM_AUTH_PUBLISHABLE_KEY"],"modules_enabled":config.get("LT_MODULES_ENABLED")=="true","monitoring_enabled":monitoring_source is not None and config.get("LT_PHASE5_MONITORING_ENABLED")=="true"}
    def paused_sender(*args, **kwargs):
        raise RuntimeError("Team invitations are paused")
    sender=build_invitation_sender(portal_origin=config["LT_TEAM_PORTAL_ORIGIN"],send_email=send_email) if invitations_enabled else paused_sender
    team_repository=TeamRepository(db)
    app.include_router(build_team_router(verified_session=identity,repository=team_repository,send_invitation=sender,invitations_enabled=invitations_enabled))
    if monitoring_source is not None and config.get("LT_PHASE5_MONITORING_ENABLED")=="true":
        from .platform_admin_monitoring import build_monitoring_router, build_legacy_admin_monitoring_router
        def queue_read():
            if not config.get("LT_MODULES_DATABASE_DSN"):return {"status":"unavailable"}
            repository=TeamRepository(lambda:connect(config["LT_MODULES_DATABASE_DSN"],connect_timeout=5))
            with repository.transaction() as cur:
                cur.execute("SELECT count(*),min(created_at) FROM public.lt_notification_events WHERE materialized_at IS NULL")
                pending,oldest=cur.fetchone()
                cur.execute("SELECT state,count(*) FROM public.lt_notification_push GROUP BY state")
                return {"status":"observed","pending":pending,"oldest_pending_at":oldest.isoformat() if oldest else None,"push_states":dict(cur.fetchall())}
        certs=certificate_read or (lambda:{"status":"unavailable"})
        app.include_router(build_monitoring_router(identity,team_repository,monitoring_source,queue_read,certs,config))
        if legacy_admin is not None:
            app.include_router(build_legacy_admin_monitoring_router(legacy_admin,monitoring_source,queue_read,certs,config))
    if config.get("LT_MODULES_ENABLED")=="true":
        if not merchant_adapters:raise RuntimeError("Verified merchant adapters required")
        from .platform_module_runtime import register_modules
        register_modules(app,config=config,connect=connect,team_session=identity,**merchant_adapters)
    return True
