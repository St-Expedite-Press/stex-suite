"""Suite project directory (``stex.platform.project-directory.v1``, handbook task H1.2).

The platform owns project records (``stex.platform.project.v1``): stable ids, titles, approved
aliases, an owner, an audience, members and links to studio resources. This package lists the
projects an actor may access, returns one by id, and resolves a name or alias to exactly one project
or to a choice. Access decides discovery only; it grants no source permission in any studio.
"""
