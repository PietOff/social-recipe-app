import time
import unittest
from unittest import mock

from fastapi.testclient import TestClient

import main

TOKEN = "a" * 32
PEOPLE = {
    "pieter": {"uid": "p", "email": "Pieter@x.nl", "email_verified": True, "name": "Pieter"},
    "fleur": {"uid": "f", "email": "fleur@x.nl", "email_verified": True, "name": "Fleur"},
    "unconfirmed": {"uid": "u", "email": "fleur@x.nl", "email_verified": False},
}


class Snap:
    def __init__(self, ref, data):
        self.reference, self.id, self.exists, self._data = ref, ref.key, data is not None, data

    def to_dict(self):
        return self._data


class Ref:
    def __init__(self, rows, key):
        self.rows, self.key = rows, key

    def get(self):
        return Snap(self, self.rows.get(self.key))

    def set(self, data):
        self.rows[self.key] = data

    def delete(self):
        self.rows.pop(self.key, None)


class Rows:
    def __init__(self, rows, want=None):
        self.rows, self.want = rows, want

    def document(self, key):
        return Ref(self.rows, key)

    def where(self, field, _op, value):
        return Rows(self.rows, (field, value))

    def limit(self, _n):
        return self

    def stream(self):
        return [Snap(Ref(self.rows, k), v) for k, v in list(self.rows.items()) if v[self.want[0]] == self.want[1]]


class Share(unittest.TestCase):
    def setUp(self):
        self.later = int(time.time() * 1000) + 10**9
        self.data = {"share_inbox": {}, "shared_links": {TOKEN: {"created_by": "p", "expires_at": self.later}}}
        fake = mock.Mock()
        fake.collection.side_effect = lambda name: Rows(self.data[name])
        for patch in (mock.patch.object(main, "db", fake), mock.patch.object(main.firebase_admin, "_apps", {"x": 1}),
                      mock.patch.object(main.fb_auth, "verify_id_token", side_effect=lambda t: PEOPLE[t])):
            patch.start()
            self.addCleanup(patch.stop)
        main._RATE_HITS.clear()
        self.client = TestClient(main.app)

    def post(self, who, path, **body):
        headers = {"Authorization": f"Bearer {who}"} if who else {}
        return self.client.post(path, json=body, headers=headers)

    def test_arrives_with_the_right_person_only(self):
        self.assertEqual(self.post("pieter", "/send-share", email=" Fleur@X.nl ", token=TOKEN, count=634).json(), {"sent": True})
        items = self.post("fleur", "/share-inbox").json()["items"]
        self.assertEqual([(i["from_name"], i["from_email"], i["token"], i["count"]) for i in items], [("Pieter", "pieter@x.nl", TOKEN, 634)])
        self.assertNotIn("from_uid", items[0])
        self.assertEqual(self.post("pieter", "/share-inbox").json()["items"], [])

        self.post("pieter", "/share-inbox/dismiss", id=items[0]["id"])
        self.assertEqual(len(self.post("fleur", "/share-inbox").json()["items"]), 1)
        self.post("fleur", "/share-inbox/dismiss", id=items[0]["id"])
        self.assertEqual(self.post("fleur", "/share-inbox").json()["items"], [])

    def test_only_your_own_links_can_be_sent(self):
        self.assertEqual(self.post("fleur", "/send-share", email="a@b.nl", token=TOKEN).status_code, 404)
        self.assertEqual(self.post("pieter", "/send-share", email="a@b.nl", token="../x").status_code, 404)

    def test_refuses_bad_addresses_and_unknown_callers(self):
        for email in ("fleur", "a b@c.nl", "pieter@x.nl"):
            self.assertEqual(self.post("pieter", "/send-share", email=email, token=TOKEN).status_code, 422, email)
        self.assertEqual(self.post(None, "/share-inbox").status_code, 401)
        self.assertEqual(self.post("unconfirmed", "/share-inbox").status_code, 403)

    def test_expired_shares_are_cleared(self):
        self.data["share_inbox"]["old"] = {"to": "fleur@x.nl", "expires_at": 1}
        self.assertEqual(self.post("fleur", "/share-inbox").json()["items"], [])
        self.assertEqual(self.data["share_inbox"], {})

    def test_one_sender_cannot_fill_someones_app(self):
        for i in range(main.MAX_WAITING_PER_SENDER):
            self.data["share_inbox"][str(i)] = {"to": "fleur@x.nl", "from_uid": "p", "expires_at": self.later}
        self.assertEqual(self.post("pieter", "/send-share", email="fleur@x.nl", token=TOKEN).status_code, 429)


if __name__ == "__main__":
    unittest.main()
