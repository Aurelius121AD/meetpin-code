"""Checks config/firebase.rules.json against the live MeetPin database.

Acts as a stranger with no login. Creates one throwaway room that expires after
a few seconds, then deletes it. Run: python tests/rules_check.py
"""
import json
import secrets
import time
import urllib.error
import urllib.request

DB = "https://meetpin-5d5a5-default-rtdb.asia-southeast1.firebasedatabase.app"
CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
CODE = "".join(secrets.choice(CHARS) for _ in range(8))
ROOM = f"meetpin_rooms/{CODE}"
failures = 0


def call(method, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(f"{DB}/{path}.json", data=data, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as res:
            return res.status
    except urllib.error.HTTPError as err:
        return err.code


def check(label, allowed, method, path, body=None):
    global failures
    status = call(method, path, body)
    # Only 401 means the rules said no; anything else unexpected is a broken test
    ok = status == 200 if allowed else status == 401
    failures += not ok
    print("PASS" if ok else "FAIL", "allow" if allowed else "block", label, f"({status})")


now = int(time.time() * 1000)
LIFE_MS = 45_000
meta = {"code": CODE, "createdAt": now, "expiresAt": now + LIFE_MS, "createdBy": "Test"}
member = {"id": "u_a", "name": "Ana", "color": "#0ea5e9", "sharing": True, "inCall": False,
          "lat": 15.1, "lng": 120.5, "updatedAt": now}
msg = {"type": "text", "senderId": "u_a", "senderName": "Ana", "text": "hi", "sentAt": now}
sig = {"from": "u_a", "connId": "c1", "type": "offer", "sdp": "v=0", "ts": now}

check("read whole database", False, "GET", "")
check("list all rooms", False, "GET", "meetpin_rooms")
check("read maintenance flag", True, "GET", "meetpin_config/maintenance")
check("change maintenance flag", False, "PUT", "meetpin_config/maintenance", True)
check("write outside MeetPin", False, "PUT", "anything", 1)
check("message in a room that does not exist", False, "PUT", f"{ROOM}/messages/m0", msg)
check("room lasting 25 hours", False, "PUT", f"{ROOM}/meta", {**meta, "expiresAt": now + 25 * 36 * 10**5})
check("room lasting 30 days", False, "PUT", f"{ROOM}/meta", {**meta, "expiresAt": now + 30 * 864 * 10**5})
check("create room", True, "PUT", f"{ROOM}/meta", meta)
check("read room with its code", True, "GET", ROOM)
check("extend someone's room", False, "PATCH", f"{ROOM}/meta", {"expiresAt": now + 3_600_000})
check("delete a room still in use", False, "DELETE", ROOM)
check("join", True, "PUT", f"{ROOM}/members/u_a", member)
check("join with in-call id", True, "PUT", f"{ROOM}/members/u_a", {**member, "inCall": True, "callId": "x1"})
check("member without a name", False, "PUT", f"{ROOM}/members/u_b", {"sharing": True, "lat": 1, "lng": 1})
check("member with code in colour", False, "PUT", f"{ROOM}/members/u_b", {**member, "id": "u_b", "color": 'red"><img>'})
check("member with 5000-letter name", False, "PUT", f"{ROOM}/members/u_b", {**member, "id": "u_b", "name": "x" * 5000})
check("impossible coordinates", False, "PUT", f"{ROOM}/members/u_b", {**member, "id": "u_b", "lat": 999})
check("unknown extra field", False, "PUT", f"{ROOM}/members/u_b", {**member, "id": "u_b", "evil": 1})
check("meeting spot", True, "PUT", f"{ROOM}/meetingSpot", {"label": "Jollibee", "lat": 15.1, "lng": 120.5, "setBy": "Ana", "updatedAt": now})
check("remove meeting spot", True, "DELETE", f"{ROOM}/meetingSpot")
check("send message", True, "PUT", f"{ROOM}/messages/m1", msg)
check("send photo", True, "PUT", f"{ROOM}/messages/m2", {**msg, "type": "photo", "mediaUrl": "data:image/jpeg;base64,AAAA"})
check("photo from another website", False, "PUT", f"{ROOM}/messages/m3", {**msg, "type": "photo", "mediaUrl": "https://evil.example/a.jpg"})
check("edit someone's message", False, "PATCH", f"{ROOM}/messages/m1", {"text": "changed"})
check("delete someone's message", False, "DELETE", f"{ROOM}/messages/m1")
check("wipe the chat", False, "DELETE", f"{ROOM}/messages")
check("call signal", True, "PUT", f"{ROOM}/signals/u_a/s1", sig)
check("clear own signals", True, "DELETE", f"{ROOM}/signals/u_a")
check("leave", True, "DELETE", f"{ROOM}/members/u_a")

time.sleep(max(0, (now + LIFE_MS) / 1000 - time.time()) + 3)
check("message after expiry", False, "PUT", f"{ROOM}/messages/m4", msg)
check("join after expiry", False, "PUT", f"{ROOM}/members/u_a", member)
check("delete expired room", True, "DELETE", ROOM)

print(f"\n{failures} failed")
raise SystemExit(bool(failures))
