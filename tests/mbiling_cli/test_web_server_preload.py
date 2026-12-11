"""The dashboard learns which modules its pages load after startup, and the next start imports them
in a background thread, so the first page view after a long idle never runs those imports on the
event loop (2026-12-11: a 219 s stall of every request on a swapping host). A name that no longer
imports leaves the record instead of failing at every start, and the setting turns it all off."""

from __future__ import annotations

import sys
import textwrap

from mbiling_cli import web_server_preload as warmup


def _package(tmp_path, monkeypatch, name: str) -> None:
    pkg = tmp_path / "src" / name
    pkg.mkdir(parents=True)
    (pkg / "__init__.py").write_text("")
    (pkg / "lourd.py").write_text(textwrap.dedent("""
        CHARGE = True
    """))
    monkeypatch.syspath_prepend(str(tmp_path / "src"))
    monkeypatch.delitem(sys.modules, name, raising=False)
    monkeypatch.delitem(sys.modules, f"{name}.lourd", raising=False)


def test_the_next_start_imports_what_the_last_one_loaded(tmp_path, monkeypatch):
    _package(tmp_path, monkeypatch, "pkg_prechargement_a")
    home = tmp_path / "home"
    warmup.write_record(warmup.record_path(home), ["pkg_prechargement_a.lourd"])

    warmup.start(home, set(sys.modules), record_seconds=0.01, max_rounds=1).join(timeout=10)

    assert sys.modules["pkg_prechargement_a.lourd"].CHARGE is True


def test_modules_loaded_after_startup_are_recorded(tmp_path, monkeypatch):
    _package(tmp_path, monkeypatch, "pkg_prechargement_b")
    home = tmp_path / "home"
    baseline = set(sys.modules)
    __import__("pkg_prechargement_b.lourd")

    warmup.start(home, baseline, record_seconds=0.01, max_rounds=1).join(timeout=10)

    recorded = warmup.read_record(warmup.record_path(home))
    assert "pkg_prechargement_b.lourd" in recorded
    assert not set(recorded) & baseline


def test_a_name_that_no_longer_imports_leaves_the_record(tmp_path):
    home = tmp_path / "home"
    warmup.write_record(warmup.record_path(home), ["module_disparu_xyz", "json"])

    warmup.start(home, set(sys.modules), record_seconds=0.01, max_rounds=1).join(timeout=10)

    assert "module_disparu_xyz" not in warmup.read_record(warmup.record_path(home))


def test_settings_follow_the_dashboard_section(monkeypatch):
    import mbiling_cli.config as config

    monkeypatch.setattr(config, "load_config", lambda: {})
    assert warmup.settings() == (True, warmup.DEFAULT_RECORD_SECONDS)
    monkeypatch.setattr(config, "load_config", lambda: {"dashboard": {
        "preload_imports": False, "preload_record_seconds": 60}})
    assert warmup.settings() == (False, 60.0)


def test_turned_off_it_starts_nothing(tmp_path, monkeypatch):
    import mbiling_cli.config as config

    monkeypatch.setattr(config, "load_config", lambda: {"dashboard": {"preload_imports": False}})
    assert warmup.arm_preload(tmp_path) is False
