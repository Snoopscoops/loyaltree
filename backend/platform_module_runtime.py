"""Opt-in module composition, owner-only initial merchant scope.
No client-supplied business or role is trusted. Disabled modules fail closed.
"""
from fastapi import Header, HTTPException
from .support_intake import Merchant
from .weekly_recap_routes import RecapOwner, RecapArchive, build_recap_router
from .support_routes import build_support_router
from .support_repository import SupportRepository
from .platform_feature_repository import FeatureRepository, build_feature_router
from .platform_notifications import NotificationRepository
from .platform_notification_access import authorized
from .platform_notification_routes import NotificationViewer, build_notification_router

def register_modules(app, *, config, connect, team_session, require_owner, verify_staff_token, get_business):
    if config.get("LT_MODULES_ENABLED")!="true":return False
    dsn=config.get("LT_MODULES_DATABASE_DSN")
    if not dsn:raise RuntimeError("Module database configuration missing")
    if dsn in {config.get("LT_TEAM_DATABASE_DSN"),config.get("LT_TEAM_IDENTITY_DSN")}:
        raise RuntimeError("Module connection must be separately restricted")
    def db():return connect(dsn,connect_timeout=5)
    features=FeatureRepository(db)
    def check(feature,audience,business=None):
        if not features.effective(feature,audience,business,ready=config.get("LT_READY_"+feature.upper())=="true"):
            raise HTTPException(403,"Feature unavailable")
    def owner_identity(authorization):
        if not authorization.startswith("Bearer "):raise HTTPException(401,"Owner authentication required")
        claims=verify_staff_token(authorization.split(" ",1)[1])
        if not claims or claims.get("role")!="owner":raise HTTPException(403,"Owner access required")
        slug=claims.get("business_public_id")
        if not slug:raise HTTPException(401,"Invalid session")
        require_owner(slug,authorization)
        business=get_business(slug)
        if not business or type(business.get("id")) is not int:raise HTTPException(404,"Business not found")
        return business["id"]
    def merchant_support(authorization:str=Header(default="")):
        business=owner_identity(authorization)
        check("support_chat","merchant",business)
        return Merchant(business,"owner:"+str(business))
    def owner_recap(authorization:str=Header(default="")):
        business=owner_identity(authorization)
        check("weekly_recaps","merchant",business)
        return RecapOwner(business,"owner:"+str(business),frozenset(),True)
    @app.get("/api/v1/business-tools/status")
    def merchant_tools_status(authorization:str=Header(default="")):
        business=owner_identity(authorization)
        return {"features":{feature:features.effective(feature,"merchant",business,
            ready=config.get("LT_READY_"+feature.upper())=="true")
            for feature in ("support_chat","weekly_recaps","help_center","notification_center")}}
    # team dependency uses the same verified individual identity as Team Management.
    from fastapi import Depends
    def team_support(s=Depends(team_session)):
        check("support_chat","team")
        return s
    def viewer(authorization:str=Header(default="")):
        # Merchant and team routes use distinct audiences; never fall back on a
        # failed merchant verification to a privileged team session.
        business=owner_identity(authorization)
        check("notification_center","merchant",business)
        return NotificationViewer("merchant","owner:"+str(business))
    app.include_router(build_notification_router(repository=NotificationRepository(db),viewer_session=viewer,
        authorize=lambda cur,s,event:authorized(cur,s.audience,s.subject,event)))
    def team_viewer(s=Depends(team_session)):
        check("notification_center","team")
        return NotificationViewer("team",s.subject)
    app.include_router(build_notification_router(repository=NotificationRepository(db),viewer_session=team_viewer,
        authorize=lambda cur,s,event:authorized(cur,s.audience,s.subject,event),prefix="/api/v1/platform/notifications"))
    app.include_router(build_feature_router(features,team_session))
    app.include_router(build_support_router(repository=SupportRepository(db),merchant_session=merchant_support,team_session=team_support))
    app.include_router(build_recap_router(owner_session=owner_recap,repository=RecapArchive(db)))
    return True
