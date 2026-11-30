"""Workspace owner of the platform API (``stex.workspace.v1``, decision D-033).

Records one actor's arrangement of registered widgets, applies validated
operation batches atomically and idempotently, and keeps recent revisions for
restore. It stores presentation state only; engine content is never copied here.
"""
