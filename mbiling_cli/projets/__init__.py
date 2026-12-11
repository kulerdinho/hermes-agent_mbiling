"""Mbiling Projets : projets, rôles des agents, cahier des charges vivant et groupes orientés résultat.

- ``catalogue`` : gabarits, rôles, niveaux d'action, types de groupes et de messages (données, jamais du code).
- ``stockage`` : magasin partagé par tous les agents de la cellule (projets, équipe, exigences, amendements,
  registre, journal, liens avec les groupes et les tâches).
- ``amendements`` : différences entre versions, analyse d'impact, plan de replanification.
- ``garde_fous`` : ce qu'un rôle peut faire selon son niveau d'action et le gabarit.
- ``registre`` : lecture des messages typés d'un groupe ([DÉCISION], [ACTION]…).
- ``charte`` : ce qu'un groupe rattaché à un projet donne à ses agents (objectif, rôles, méthode).

Conception : ``docs/superpowers/specs/2026-12-11-projets-groupes-roles-design.md``.
"""
