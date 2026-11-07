"""The agent channel (``spec/agent/channel.md``): one message set, spoken as ``View.agent`` methods in Python and as
``cavitas`` verbs in a shell (``viewing``, ``watch``, ``set``, ``select``, ``annotate``, ``shot``, ``check``,
``signoff``). Every atom crosses as a :class:`Selection`, ``(run, frame, site, image)``.
"""

from .channel import ViewAgent, agent_of
from .errors import Refused
from .identity import Selection, run_id

__all__ = ["Refused", "Selection", "ViewAgent", "agent_of", "run_id"]
