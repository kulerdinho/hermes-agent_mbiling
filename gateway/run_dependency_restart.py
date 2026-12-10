"""A supervised gateway restarts itself between turns once newly installed dependencies await it.

The gateway imports from the dependency generation it booted on; an install by any process publishes
a new one it cannot load in-flight (``mbiling_cli.dependency_restart``). Under a supervisor that
restarts it (the same condition ``/restart`` uses for its exit-75 route) the gateway waits until no
agent work is running, then takes the normal ``request_restart`` path: admission closes, the drain
lets any turn that slipped in finish, and the supervisor boots a fresh process on the new generation.
An unsupervised auto-started gateway is handled by ``gateway.run_idle_exit`` instead.
"""

from __future__ import annotations

import asyncio
import logging

logger = logging.getLogger("gateway.run")


async def dependency_restart_watcher(runner) -> None:
    from mbiling_cli.dependency_restart import new_install_probe, settings

    pending_reason = await asyncio.to_thread(new_install_probe)
    while runner._running and not runner._draining:
        enabled, poll_s = await asyncio.to_thread(settings)
        await asyncio.sleep(poll_s)
        if not enabled or not runner._running or runner._draining:
            continue
        reason = await asyncio.to_thread(pending_reason)
        if not reason or runner._active_work_count():
            continue
        logger.info("Restarting between turns to load newly installed dependencies: %s", reason)
        runner.request_restart(detached=False, via_service=True)
        return


def arm_dependency_restart(runner) -> bool:
    """Start the watcher when a supervisor restarts this gateway. Returns whether it armed."""
    from gateway.restart import is_container_restart_context, is_gateway_supervisor_process

    if not (is_gateway_supervisor_process() or is_container_restart_context()):
        return False
    runner._spawn_supervised(lambda: dependency_restart_watcher(runner), "dependency_restart_watcher")
    return True
