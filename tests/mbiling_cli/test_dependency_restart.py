"""After an install publishes a new dependency generation, a supervised process restarts itself to
load it, so nobody has to restart the gateway or dashboard by hand. It restarts only for an install
newer than the process: one it could not boot onto would otherwise make it restart in a loop."""

from __future__ import annotations

from mbiling_cli import dependency_restart
from mbiling_cli.dependency_restart import new_install_probe, settings


def _sequence(*answers):
    seq = iter(answers)
    last = [answers[-1]]

    def probe():
        value = next(seq, last[0])
        if isinstance(value, Exception):
            raise value
        return value

    return probe


def test_a_generation_published_after_start_asks_for_a_restart():
    reason = new_install_probe(_sequence((None, None), (None, None), (None, "generation g2 was published")))
    assert reason() is None
    assert reason() == "generation g2 was published"


def test_a_mismatch_already_there_at_start_does_not_loop_restarts():
    stale = "generation g2 was published after this process loaded g1"
    reason = new_install_probe(_sequence((None, stale)))
    assert reason() is None
    # A later publication still counts.
    newer = new_install_probe(_sequence((None, stale), (None, "generation g3 was published")))
    assert newer() == "generation g3 was published"


def test_an_install_this_process_ran_always_counts():
    reason = new_install_probe(_sequence((None, None), ("stt-whisper installed", None)))
    assert reason() == "stt-whisper installed"


def test_an_unreadable_selection_keeps_the_process_up():
    reason = new_install_probe(_sequence(OSError("facts.json unreadable")))
    assert reason() is None


def test_settings_follow_the_updates_section(monkeypatch):
    import mbiling_cli.config as config

    monkeypatch.setattr(config, "load_config", lambda: {})
    assert settings() == (True, dependency_restart.DEFAULT_POLL_SECONDS)
    monkeypatch.setattr(config, "load_config", lambda: {"updates": {
        "restart_after_install": False, "restart_after_install_poll_seconds": 5}})
    assert settings() == (False, 5.0)
    monkeypatch.setattr(config, "load_config", lambda: {"updates": {"restart_after_install_poll_seconds": "x"}})
    assert settings() == (True, dependency_restart.DEFAULT_POLL_SECONDS)
