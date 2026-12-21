import importlib
import sys
import types
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

KEY = "k" * 32
H = {"x-api-key": KEY}
EMAIL = "alice@example.com"


class FakeAnalyzer:
    def __init__(self, spans=None):
        self.spans = spans

    def analyze(self, text, language, entities):
        if self.spans is not None:
            return [types.SimpleNamespace(entity_type=t, start=s, end=e, score=sc) for (t, s, e, sc) in self.spans]
        start = text.find(EMAIL)
        if start < 0:
            return []
        return [types.SimpleNamespace(entity_type="EMAIL_ADDRESS", start=start, end=start + len(EMAIL), score=0.99)]


@pytest.fixture
def env(monkeypatch, tmp_path):
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'edge.db'}")
    monkeypatch.setenv("EDGE_MODE", "true")
    monkeypatch.setenv("EDGE_API_KEY", KEY)
    monkeypatch.setenv("EDGE_EXECUTE_ENABLED", "true")
    monkeypatch.setenv("EDGE_VAULT_KEY", Fernet.generate_key().decode())
    monkeypatch.setenv("OFFLINE_MODEL_PATH", str(tmp_path / "missing.gguf"))
    for name in ("database", "main", "services.local_intelligence"):
        monkeypatch.delitem(sys.modules, name, raising=False)
    presidio = types.ModuleType("presidio_analyzer")
    presidio.AnalyzerEngine = FakeAnalyzer
    monkeypatch.setitem(sys.modules, "presidio_analyzer", presidio)
    importlib.import_module("database").init_db()
    main = importlib.import_module("main")
    main.local_intelligence.analyzer = FakeAnalyzer()
    main.local_intelligence._analyzer_loaded = True
    return main, TestClient(main.app)


def test_execute_does_not_pretend_to_succeed(env):
    _, client = env
    r = client.post("/execute", headers=H, json={"action": "CLICK", "payload": {"selector": "#a"}})
    assert r.status_code == 501


def test_missing_model_is_an_error_not_invented_output(env):
    _, client = env
    assert client.post("/v1/score_intent", headers=H, json={"text": "hello"}).status_code == 503
    assert client.post("/v1/generate_offline", headers=H, json={"prompt": "hello"}).status_code == 503


def test_same_session_can_be_sanitized_twice_without_colliding(env):
    _, client = env
    body = {"text": f"mail {EMAIL}", "tenant_id": "team-a", "session_id": "s1"}
    first = client.post("/v1/sanitize", headers=H, json=body)
    second = client.post("/v1/sanitize", headers=H, json=body)
    assert first.status_code == 200 and second.status_code == 200, second.text
    assert first.json()["stats"] == {"EMAIL_ADDRESS": 1}
    assert second.json()["stats"] == {"EMAIL_ADDRESS": 1}
    assert "EMAIL_ADDRESS_2" in second.json()["sanitized_text"]
    r = client.post("/v1/reidentify", headers=H, json={"token": "s1_EMAIL_ADDRESS_2", "tenant_id": "team-a"})
    assert r.json() == {"original": EMAIL}


def test_overlapping_matches_do_not_garble_the_text(env):
    main, client = env
    text = "see http://alice@example.com/x now"
    url_start = text.find("http")
    mail_start = text.find("alice")
    main.local_intelligence.analyzer = FakeAnalyzer([
        ("URL", url_start, url_start + len("http://alice@example.com/x"), 0.6),
        ("EMAIL_ADDRESS", mail_start, mail_start + len(EMAIL), 0.95),
    ])
    r = client.post("/v1/sanitize", headers=H, json={"text": text, "tenant_id": "team-a", "session_id": "s2"})
    assert r.status_code == 200
    out = r.json()["sanitized_text"]
    assert out.count("<EMAIL_ADDRESS_1") == 1
    assert "<URL" not in out
    assert "alice" not in out and "example.com" not in out
    assert out.startswith("see http://") and out.endswith("/x now")
