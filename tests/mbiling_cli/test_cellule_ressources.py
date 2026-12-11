"""System page in a Mbiling cloud cell: the organisation's own capacity and use (cgroup limits,
its data folder against MBILING_CELLULE_DISQUE), never the server's."""

from __future__ import annotations

from mbiling_cli.cellule_ressources import ressources_cellule, taille_octets


def faux_cgroup(racine, memoire_max="1073741824", cpu_max="100000 100000"):
    racine.mkdir()
    (racine / "cgroup.controllers").write_text("cpu memory\n")
    (racine / "memory.max").write_text(memoire_max + "\n")
    (racine / "memory.current").write_text("536870912\n")
    (racine / "memory.stat").write_text("anon 1\ninactive_file 268435456\n")
    (racine / "cpu.max").write_text(cpu_max + "\n")
    (racine / "cpu.stat").write_text("usage_usec 1000\n")
    return racine


def test_hors_cellule_rien(tmp_path, monkeypatch):
    monkeypatch.delenv("MBILING_ORGANISATION", raising=False)
    assert ressources_cellule(tmp_path, faux_cgroup(tmp_path / "cg")) is None


def test_capacite_et_usage_de_la_cellule(tmp_path, monkeypatch):
    monkeypatch.setenv("MBILING_ORGANISATION", "org-ab12cd34")
    monkeypatch.setenv("MBILING_CELLULE_DISQUE", "10g")
    donnees = tmp_path / "data"
    (donnees / "sessions").mkdir(parents=True)
    (donnees / "sessions" / "a.json").write_bytes(b"x" * 10_000)
    info = ressources_cellule(donnees, faux_cgroup(tmp_path / "cg", cpu_max="50000 100000"), mesure_cpu=0)
    assert info["cellule"] is True and info["organisation"] == "org-ab12cd34"
    assert info["memory"] == {"total": 1024 ** 3, "used": 256 * 1024 ** 2, "available": 768 * 1024 ** 2, "percent": 25.0}
    assert info["cpu_count"] == 0.5
    assert info["disk"]["total"] == 10 * 1024 ** 3 and info["disk"]["used"] >= 10_000


def test_sans_limite_de_memoire_ni_disque(tmp_path, monkeypatch):
    monkeypatch.setenv("MBILING_ORGANISATION", "org-test")
    monkeypatch.delenv("MBILING_CELLULE_DISQUE", raising=False)
    info = ressources_cellule(tmp_path, faux_cgroup(tmp_path / "cg", memoire_max="max", cpu_max="max 100000"), mesure_cpu=0)
    assert "memory" not in info and "cpu_count" not in info
    assert info["disk"]["total"] is None


def test_taille_octets():
    assert taille_octets("10g") == 10 * 1024 ** 3 and taille_octets("768m") == 768 * 1024 ** 2
    assert taille_octets("2048") == 2048 and taille_octets("dix") is None
