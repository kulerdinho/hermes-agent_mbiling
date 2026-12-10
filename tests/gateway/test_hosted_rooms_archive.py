"""Archiving a hosted room: out of the viewer's default list, history and driver untouched."""

from __future__ import annotations

import sqlite3

import pytest

from gateway import hosted_rooms as rooms


def _create(db, room_id, now):
    return rooms.create_room(
        db, room_id=room_id, name=f"Room {room_id}", members=[{"profile": "ops", "handle": "ops"}],
        authority_gateway_id="gateway-a", now=now)


def _ids(listing):
    return [room["room_id"] for room in listing]


def test_archived_room_leaves_the_viewer_list_and_comes_back(tmp_path):
    db = tmp_path / "rooms.db"
    _create(db, "room-1", now=10)
    _create(db, "room-2", now=20)

    archived = rooms.set_room_archived(db, room_id="room-1", archived=True, now=30)

    assert archived["archived_at"] == 30.0
    # A list preference, not room history: the room keeps its place and revision.
    assert archived["updated_at"] == 10.0
    assert archived["revision"] == 1
    assert _ids(rooms.list_rooms(db, archived="exclude")) == ["room-2"]
    assert _ids(rooms.list_rooms(db, archived="only")) == ["room-1"]
    # The default still lists every room: the driver and the gateway import rely on it.
    assert _ids(rooms.list_rooms(db)) == ["room-2", "room-1"]

    restored = rooms.set_room_archived(db, room_id="room-1", archived=False)

    assert "archived_at" not in restored
    assert _ids(rooms.list_rooms(db, archived="exclude")) == ["room-2", "room-1"]
    assert rooms.list_rooms(db, archived="only") == []


def test_archive_refuses_disbanded_and_unknown_rooms(tmp_path):
    db = tmp_path / "rooms.db"
    _create(db, "room-1", now=10)
    rooms.disband_room(db, room_id="room-1", expected_gateway_id="gateway-a", expected_epoch=1)

    with pytest.raises(rooms.RoomNotFoundError):
        rooms.set_room_archived(db, room_id="room-1", archived=True)
    with pytest.raises(rooms.RoomNotFoundError):
        rooms.set_room_archived(db, room_id="missing", archived=True)
    with pytest.raises(rooms.HostedRoomError):
        rooms.list_rooms(db, archived="sometimes")


def test_store_without_the_archive_column_is_migrated(tmp_path):
    db = tmp_path / "rooms.db"
    _create(db, "room-1", now=10)
    conn = sqlite3.connect(db)
    try:
        conn.execute("ALTER TABLE hosted_rooms DROP COLUMN archived_at")
        conn.commit()
    finally:
        conn.close()

    assert _ids(rooms.list_rooms(db, archived="exclude")) == ["room-1"]
    assert rooms.set_room_archived(db, room_id="room-1", archived=True, now=40)["archived_at"] == 40.0
