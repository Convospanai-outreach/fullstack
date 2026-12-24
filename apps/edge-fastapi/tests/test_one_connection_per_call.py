"""A call that holds one DB connection while its activity log waits for a second one can lock up the pool:
the cloud looks up every placeholder of a reply in parallel, and the pool is small (2 + 2 on a node)."""
import importlib
import sys
import types
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest
from cryptography.fernet import Fernet
from sqlalchemy import event


@pytest.fixture
def modules(monkeypatch, tmp_path):
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'edge.db'}")
    monkeypatch.setenv("EDGE_VAULT_KEY", Fernet.generate_key().decode())
    for name in ("database", "services.local_intelligence"):
        monkeypatch.delitem(sys.modules, name, raising=False)
    presidio = types.ModuleType("presidio_analyzer")
    presidio.AnalyzerEngine = object
    monkeypatch.setitem(sys.modules, "presidio_analyzer", presidio)
    database = importlib.import_module("database")
    database.init_db()
    return database, importlib.import_module("services.local_intelligence")


def activity(database):
    db = database.SessionLocal()
    try:
        return [row.function for row in db.query(database.EdgeActivityLog).all()]
    finally:
        db.close()


def test_reidentify_never_holds_two_connections(modules):
    database, local_intelligence = modules
    service = local_intelligence.LocalIntelligenceService(database.SessionLocal)
    db = database.SessionLocal()
    db.add(database.PIITokenMap(token_id="s1_PERSON_1", original_text=service._encrypt_pii("Asha"),
                                token_type="PERSON", session_id="s1", tenant_id="team-a"))
    db.commit()
    db.close()

    held = {"now": 0, "most": 0}

    def checkout(*_):
        held["now"] += 1
        held["most"] = max(held["most"], held["now"])

    def checkin(*_):
        held["now"] -= 1

    event.listen(database.engine, "checkout", checkout)
    event.listen(database.engine, "checkin", checkin)

    assert service.reidentify_token("s1_PERSON_1", "team-a", "s1") == "Asha"
    assert held["most"] == 1
    assert activity(database) == ["reidentify"]


@pytest.mark.parametrize("similarity, status", [(0.9, "APPROVED"), (0.5, "REJECTED")])
def test_critique_never_holds_two_connections(modules, similarity, status):
    """SQLite has no vector search, so the sessions are stand-ins that count how many are open."""
    database, local_intelligence = modules
    held = {"now": 0, "most": 0}

    class Session:
        def __init__(self):
            self.open = True
            held["now"] += 1
            held["most"] = max(held["most"], held["now"])

        def query(self, _model):
            return types.SimpleNamespace(count=lambda: 1)

        def execute(self, _sql, _params):
            return types.SimpleNamespace(fetchone=lambda: (1.0, similarity))

        def add(self, _row):
            pass

        def commit(self):
            pass

        def close(self):
            if self.open:
                self.open = False
                held["now"] -= 1

    service = local_intelligence.LocalIntelligenceService(Session)
    service._embedding_loaded = True
    service.embedding_model = types.SimpleNamespace(encode=lambda _text: types.SimpleNamespace(tolist=lambda: [0.0]))

    assert service.critique_response("draft")["status"] == status
    assert held == {"now": 0, "most": 1}
