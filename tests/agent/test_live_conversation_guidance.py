"""Live-conversation guidance: how the agent talks with a user who keeps writing mid-task.

The block rides next to STEER_CHANNEL_NOTE (tools, not one-shot) and is gated by
``agent.live_conversation_guidance`` (default on); the steer join itself is untouched.
"""

from types import SimpleNamespace
from unittest.mock import patch

from agent.prompt_builder import LIVE_CONVERSATION_GUIDANCE, STEER_CHANNEL_NOTE
from agent.system_prompt import _guidance_parts
from mbiling_cli.config_defaults import DEFAULT_CONFIG


def _agent(**overrides):
    base = dict(
        valid_tool_names=["terminal"],
        _task_completion_guidance=False,
        _parallel_tool_call_guidance=False,
        _tool_use_enforcement=False,
        _oneshot_session=False,
        model="",
        provider="",
    )
    base.update(overrides)
    return SimpleNamespace(**base)


def _parts(agent):
    with patch("agent.system_prompt._tool_guidance_block", return_value=None):
        return _guidance_parts(agent)


def test_block_follows_the_steer_note_by_default():
    parts = _parts(_agent())
    assert LIVE_CONVERSATION_GUIDANCE in parts
    assert parts.index(LIVE_CONVERSATION_GUIDANCE) == parts.index(STEER_CHANNEL_NOTE) + 1


def test_config_flag_turns_it_off():
    parts = _parts(_agent(_live_conversation_guidance=False))
    assert STEER_CHANNEL_NOTE in parts
    assert LIVE_CONVERSATION_GUIDANCE not in parts


def test_absent_without_tools_or_in_a_one_shot():
    assert LIVE_CONVERSATION_GUIDANCE not in _parts(_agent(valid_tool_names=[]))
    assert LIVE_CONVERSATION_GUIDANCE not in _parts(_agent(_oneshot_session=True))


def test_default_config_enables_it():
    assert DEFAULT_CONFIG["agent"]["live_conversation_guidance"] is True


def test_block_covers_the_conversation_rules():
    text = LIVE_CONVERSATION_GUIDANCE
    for needle in ("arrival order", "short answer", "explicitly asks you to stop", "vision_analyze",
                   "video_analyze", "read_file", "user's language"):
        assert needle in text
