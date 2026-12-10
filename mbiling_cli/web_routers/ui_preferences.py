"""``/api/ui-preferences``: the Webapp's door to this machine's UI preferences store (#145213).

Thin HTTP over :mod:`mbiling_cli.ui_preferences`. The store belongs to the machine serving the
Webapp, so every browser and origin that opens it reads and writes the same document native
Desktop on this machine uses (through its preload capability, not this route). Mounted only on
surfaces whose policy names ``ui_preferences`` (404 elsewhere) and, like every ``/api/`` route,
only past the session-token / sign-in gate.

On a shared gateway (any surface but the Webapp, e.g. a Mbiling cloud cell) a signed-in account
gets its own store (:func:`ui_preferences.account_store_path`): Mbiling Web and every Desktop
connected to that cell then show the same preferences for that account, and never another
account's. The Webapp keeps the machine store it shares with native Desktop on that machine.
"""

from __future__ import annotations

from typing import Optional

from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from mbiling_cli import ui_preferences

router = APIRouter()


class PreferencesPatch(BaseModel):
    #: Per-key changes; ``null`` deletes the key (the renderer's "back to default").
    values: dict[str, Optional[str]] = Field(default_factory=dict)
    #: This browser's first contact with the store generation: adds only the keys the store
    #: lacks, never overwriting or deleting one.
    seed: bool = False


def _store(request: Request) -> Optional[Path]:
    """The signed-in account's store on a shared gateway; ``None`` (the machine store) otherwise."""
    from mbiling_cli.web_server_surface import surface

    session = getattr(request.state, "session", None)
    account = str(getattr(session, "user_id", "") or "") if session is not None else ""
    if not account or surface(request.app.state) == "webapp":
        return None
    return ui_preferences.account_store_path(account)


@router.get("/api/ui-preferences")
def get_ui_preferences(request: Request) -> dict:
    try:
        return ui_preferences.read_preferences(_store(request))
    except ui_preferences.PreferencesBusy as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.patch("/api/ui-preferences")
def patch_ui_preferences(body: PreferencesPatch, request: Request) -> dict:
    try:
        return ui_preferences.write_preferences(body.values, seed=body.seed, path=_store(request))
    except ui_preferences.PreferencesError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ui_preferences.PreferencesBusy as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
