"""Daily nearby relevance schedule. No device tracking and no provider calls."""
import re
from datetime import datetime, timedelta, timezone

MANILA = timezone(timedelta(hours=8))

def valid_time(value):
    return isinstance(value,str) and re.fullmatch(r'(?:[01][0-9]|2[0-3]):[0-5][0-9]',value) is not None

def valid_schedule(start,end):
    return (start is None and end is None) or (valid_time(start) and valid_time(end) and start != end)

def active(config, now=None):
    if not config.get('enabled'):
        return False
    start,end=config.get('daily_start'),config.get('daily_end')
    if not valid_schedule(start,end):
        return False
    if start is None:
        return True
    now=now or datetime.now(MANILA)
    if now.tzinfo is None:
        now=now.replace(tzinfo=MANILA)
    clock=now.astimezone(MANILA).strftime('%H:%M')
    return start<=clock<end if start<end else clock>=start or clock<end

def state_key(config, now=None):
    """Stable per config revision and effective on/off state."""
    return (config.get('updated_at'), active(config,now))
