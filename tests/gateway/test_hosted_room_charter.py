"""A Group Chat linked to a Mbiling project: charter in the room log, role cards and method in member turns,
register kept from typed messages."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from gateway import hosted_room_context as context
from gateway import hosted_room_discussion as discussion
from gateway import hosted_rooms
from mbiling_cli.projets import amendements, charte, registre, stockage
from mbiling_cli.projets.catalogue import construire

ROOM_ID = "room-projet"
PROFILES = ("dev", "qa")
MEMBERS = [{"member_id": f"member-{p}", "profile": p, "handle": p} for p in PROFILES]


@pytest.fixture
def room_db(tmp_path: Path) -> Path:
    db = tmp_path / "state.db"
    hosted_rooms.create_room(
        db, room_id=ROOM_ID, name="Réservations", members=MEMBERS,
        authority_gateway_id=hosted_rooms.local_authority_gateway_id(), now=1)
    return db


@pytest.fixture
def cat():
    return construire(None)


@pytest.fixture
def projets(tmp_path: Path, cat):
    conn = stockage.ouvrir(tmp_path / "projets.db")
    projet_id = stockage.creer_projet(conn, cat, nom="Application de réservation", gabarit_id="dev_logiciel",
                                      auteur="kule", objectif="Livrer l'application", responsable="kule")
    stockage.ajouter_membre(conn, cat, projet_id, membre_id="dev", nature="agent", role_id="developpeur", auteur="kule")
    stockage.ajouter_membre(conn, cat, projet_id, membre_id="qa", nature="agent", role_id="testeur", auteur="kule")
    version = stockage.creer_version(conn, projet_id, [{"numero": "E1", "titre": "Réserver une chambre"}],
                                     auteur="kule")
    stockage.decider_version(conn, projet_id, version, accepte=True, par="kule")
    stockage.lier_groupe(conn, cat, projet_id, ROOM_ID, auteur="kule", type_groupe="reunion", animateur="dev",
                         ordre_du_jour="1. Choix de la base 2. Planning")
    yield conn, projet_id
    conn.close()


def _say(db: Path, event_id: str, text: str) -> dict:
    return hosted_rooms.append_event(
        db, room_id=ROOM_ID, event_id=event_id, kind="message.user", actor={"kind": "user", "id": "desktop"},
        payload={"text": text, "thread_id": "t1"},
        authority_gateway_id=hosted_rooms.local_authority_gateway_id(), authority_epoch=1)


def _prompts(db: Path, before_seq: int) -> dict[str, str]:
    room = hosted_rooms.room_state(db, room_id=ROOM_ID)
    room["members"] = MEMBERS
    events = hosted_rooms.read_events(db, room_id=ROOM_ID, limit=hosted_rooms.MAX_LOG_LIMIT)["events"]
    decision = discussion.plan_next_task(
        room, events, local_profiles=PROFILES,
        room_context=context.room_context(db, room_id=ROOM_ID, before_seq=before_seq))
    return {decision.task.member.profile: decision.task.payload["prompt"]}


def test_charter_gives_each_member_its_own_role_and_the_method(room_db, projets, cat):
    conn, projet_id = projets
    context.set_room_context(room_db, room_id=ROOM_ID, event_id="ctx-0", purpose="Projet hôtel", notes="Note")
    charte.publier(conn, cat, room_db_path=room_db, room_id=ROOM_ID, event_id="charte-1")

    saved = context.room_context(room_db, room_id=ROOM_ID)
    assert (saved["purpose"], saved["notes"], saved["project_id"], saved["group_type"]) == (
        "Projet hôtel", "Note", projet_id, "reunion")
    roles = json.loads(saved["roles"])
    assert roles["member-dev"].startswith("Développeur") and "Tu es l'animateur" in roles["member-dev"]
    assert roles["member-qa"].startswith("Testeur") and "animateur" not in roles["member-qa"]

    message = _say(room_db, "u1", "@dev où en est-on ?")
    prompt = _prompts(room_db, message["seq"])["dev"]
    assert "Expected result of this group: Livrer l'application" in prompt
    assert "This group is done when: Tous les points de l'ordre du jour" in prompt
    assert "Cahier des charges en vigueur : version 1" in prompt
    assert "Your role in this group (@dev):\n  Développeur" in prompt
    assert "Testeur" not in prompt.split("Working method")[0].split("Your role")[1]
    assert "Working method of this group:" in prompt and "[PROPOSITION]" in prompt
    assert "Ordre du jour : 1. Choix de la base 2. Planning" in prompt
    assert prompt.index("Your role") < prompt.index("User (user): @dev")


def test_charter_retry_is_idempotent_and_an_edit_keeps_it(room_db, projets, cat):
    conn, _ = projets
    first = charte.publier(conn, cat, room_db_path=room_db, room_id=ROOM_ID, event_id="charte-1")
    again = charte.publier(conn, cat, room_db_path=room_db, room_id=ROOM_ID, event_id="charte-1")
    assert again["event"]["seq"] == first["event"]["seq"]

    # A client that only edits purpose and notes keeps the project charter.
    context.set_room_context(room_db, room_id=ROOM_ID, event_id="ctx-2", purpose="Nouveau but", notes="")
    saved = context.room_context(room_db, room_id=ROOM_ID)
    assert saved["purpose"] == "Nouveau but" and saved["group_type"] == "reunion" and saved["roles"]

    # An explicit empty value clears a charter field.
    context.set_room_context(room_db, room_id=ROOM_ID, event_id="ctx-3", purpose="", notes="", method="")
    assert "method" not in context.room_context(room_db, room_id=ROOM_ID)


def test_charter_fields_are_validated(room_db):
    with pytest.raises(hosted_rooms.HostedRoomError, match="roles"):
        context.set_room_context(room_db, room_id=ROOM_ID, event_id="c1", purpose="", notes="", roles="[1]")
    with pytest.raises(hosted_rooms.HostedRoomError, match="brief"):
        context.set_room_context(room_db, room_id=ROOM_ID, event_id="c2", purpose="", notes="",
                                 brief="x" * (context.CHARTER_LIMITS["brief"] + 1))


def test_typed_messages_feed_the_register_and_amendments(room_db, projets, cat):
    conn, projet_id = projets
    _say(room_db, "u1", "[DÉCISION] On garde PostgreSQL. [ACTION] @dev migrer le schéma avant 2026-12-20")
    _say(room_db, "u2", "[AMENDEMENT] Ajouter l'export des réservations en PDF")

    handles = {m["member_id"]: m["handle"] for m in MEMBERS}
    bilan = registre.synchroniser(conn, cat, room_db_path=room_db, room_id=ROOM_ID, handles=handles)
    assert bilan["inscrits"] == 2 and bilan["amendements"] == 1
    again = registre.synchroniser(conn, cat, room_db_path=room_db, room_id=ROOM_ID, handles=handles)
    assert again == {"lus": 0, "inscrits": 0, "amendements": 0}

    entrees = {e["type"]: e for e in stockage.registre(conn, projet_id)}
    assert entrees["action"]["responsable"] == "dev" and entrees["action"]["echeance"] == "2026-12-20"
    assert [a["texte"] for a in amendements.amendements(conn, projet_id)] == [
        "Ajouter l'export des réservations en PDF"]
    assert "On garde PostgreSQL." in charte.carnet(conn, projet_id)
