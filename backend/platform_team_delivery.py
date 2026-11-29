"""Team invite email adapter. Transport is injected from the existing mail service."""
from datetime import timezone
from html import escape
from urllib.parse import urlsplit
from .platform_team_invites import normalized_email, token_digest

def build_invitation_sender(*, portal_origin, send_email):
    origin=portal_origin.rstrip("/")
    parsed=urlsplit(origin)
    if parsed.scheme!="https" or not parsed.hostname or parsed.username or parsed.password or parsed.path or parsed.query or parsed.fragment:
        raise ValueError("Invalid invitation portal origin")
    def deliver(email,raw,expires_at):
        recipient=normalized_email(email)
        token_digest(raw)
        if expires_at.tzinfo is None:
            raise ValueError("Invalid invitation expiry")
        # Fragment is not transmitted in HTTP requests. Client must remove
        # it immediately and submit only over TLS after verified login.
        link=escape(origin+"/team/accept#token="+raw,quote=True)
        expires=escape(expires_at.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"))
        body=(
            "<h2>Your LoyaltyTree team invitation</h2>"
            "<p>You have been invited to join the internal LoyaltyTree team.</p>"
            "<p>Sign in using your verified team email and activate your account.</p>"
            f'<p><a href="{link}">Accept invitation</a></p>'
            f"<p>This invitation expires on {expires}. Do not share it.</p>"
            "<p>If you were not expecting this invitation, ignore this email.</p>"
        )
        # Provider must disable link tracking and avoid logging body or token.
        if send_email(recipient,"LoyaltyTree team invitation",body) is not True:
            raise RuntimeError("Invitation delivery not confirmed")
    return deliver
