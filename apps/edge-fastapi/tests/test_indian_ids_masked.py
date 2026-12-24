"""Runs the real presidio and spaCy (requirements.pi.txt), so it is skipped where they are not installed."""
import importlib
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest
from cryptography.fernet import Fernet

pytest.importorskip("presidio_analyzer")
pytest.importorskip("en_core_web_sm")

# A made-up number that passes the Aadhaar check digit.
AADHAAR = "234123412346"


@pytest.fixture(scope="module")
def mask(tmp_path_factory):
    with pytest.MonkeyPatch.context() as mp:
        mp.setenv("DATABASE_URL", f"sqlite:///{tmp_path_factory.mktemp('edge') / 'edge.db'}")
        mp.setenv("EDGE_VAULT_KEY", Fernet.generate_key().decode())
        mp.setenv("EDGE_SPACY_MODEL", "en_core_web_sm")
        mp.delenv("PII_ENTITY_TYPES", raising=False)
        for name in ("database", "services.local_intelligence"):
            mp.delitem(sys.modules, name, raising=False)
        database = importlib.import_module("database")
        database.init_db()
        service = importlib.import_module("services.local_intelligence").LocalIntelligenceService(database.SessionLocal)
        yield lambda text: service.sanitize_and_tag(text, "s1", "team-a")


@pytest.mark.parametrize("written", [
    AADHAAR,
    "2341 2341 2346",
    "2341-2341-2346",
    "2341\u00a02341\u00a02346",
    "2341 2341\n2346",
])
def test_aadhaar_is_masked_however_it_is_spaced(mask, written):
    masked, stats = mask(f"My Aadhaar is {written}, thanks")
    assert stats.get("IN_AADHAAR") == 1, masked
    assert "2341" not in masked and "2346" not in masked


@pytest.mark.parametrize("written", ["ABCPK1234L", "abcpk1234l"])
def test_pan_is_masked(mask, written):
    masked, stats = mask(f"My PAN is {written}, thanks")
    assert stats.get("IN_PAN") == 1, masked
    assert written not in masked


@pytest.mark.parametrize("text", ["Order 1234 5678 9012 shipped", "Invoice 2024 1224 0001 attached", "Ref 2341 2341 2347"])
def test_a_number_that_fails_the_aadhaar_check_is_left_alone(mask, text):
    assert "IN_AADHAAR" not in mask(text)[1]


@pytest.mark.parametrize("text, word", [
    ("Yes I am interested, call me on 98765 43210", "interested"),
    ("I would appreciate a call, 9876543210", "appreciate"),
])
def test_an_ordinary_word_before_a_number_is_not_taken_for_a_pan(mask, text, word):
    masked, stats = mask(text)
    assert word in masked
    assert "IN_PAN" not in stats
