"""H1.1 wire contracts for the MVP (D-038): schemas, fixtures and cross-record rules.

Covers the shared contracts that producers and consumers in both repositories build against:
``protocol/igor/{decision,decision-selection,association,job}.v1``,
``protocol/hermes/{retrieval-brief,retrieval-result,selection}.v1`` and
``protocol/knowledge/event.v1``. Each schema must be valid JSON Schema 2020-12 with closed records;
each fixture file beside it (``fixtures/<name>.fixtures.json``) lists valid values, values the schema
must refuse, and values the schema accepts but a cross-record rule refuses. The rules are the ones a
JSON Schema cannot express (a citation must name returned evidence; a resolved decision has a
selection among its options). Fixtures are synthetic; no producer or consumer exists yet.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import jsonschema
import pytest
from conftest import PROTOCOL

CONTRACTS: dict[str, str] = {
    "stex.igor.decision.v1": "igor/decision.v1",
    "stex.igor.decision-selection.v1": "igor/decision-selection.v1",
    "stex.igor.association.v1": "igor/association.v1",
    "stex.igor.job.v1": "igor/job.v1",
    "stex.hermes.retrieval-brief.v1": "hermes/retrieval-brief.v1",
    "stex.hermes.retrieval-result.v1": "hermes/retrieval-result.v1",
    "stex.hermes.selection.v1": "hermes/selection.v1",
    "stex.knowledge.event.v1": "knowledge/event.v1",
}


def load(path: Path) -> Any:
    """Reads one JSON document from the protocol tree."""
    return json.loads(path.read_text(encoding="utf-8"))


def schema_path(stem: str) -> Path:
    """``igor/decision.v1`` -> ``protocol/igor/decision.v1.schema.json``."""
    return PROTOCOL / f"{stem}.schema.json"


def fixtures_path(stem: str) -> Path:
    """``igor/decision.v1`` -> ``protocol/igor/fixtures/decision.v1.fixtures.json``."""
    owner, name = stem.split("/")
    return PROTOCOL / owner / "fixtures" / f"{name}.fixtures.json"


# --- Cross-record rules: what each consumer must also enforce ------------------------------------


def decision_rules(record: dict[str, Any]) -> list[str]:
    """A resolved decision has a selection, and the selection is one of its options."""
    problems = []
    if record["status"] == "resolved" and "selection" not in record:
        problems.append("a resolved decision has no selection")
    selection = record.get("selection")
    if selection and selection["optionId"] not in {option["id"] for option in record["options"]}:
        problems.append("the selection is not one of the options")
    return problems


def association_rules(record: dict[str, Any]) -> list[str]:
    """An association names the decision or the match that made it."""
    problems = []
    if record["origin"] == "decision" and "decisionId" not in record:
        problems.append("a decision association names its decision")
    if record["origin"] == "exact-match" and "matched" not in record:
        problems.append("an exact-match association records what matched")
    return problems


def job_rules(record: dict[str, Any]) -> list[str]:
    """A dispatched or committed job persisted its operation id and request digest first."""
    if record["phase"] in {"dispatched", "committed", "proof-pending"} and not (
        "operationId" in record and "requestDigest" in record
    ):
        return ["a dispatched job lacks its operation id or request digest"]
    return []


def brief_rules(record: dict[str, Any]) -> list[str]:
    """Not-needed says why; anything else has a query."""
    if record["intent"] == "not-needed":
        return [] if "notNeededReason" in record else ["a not-needed brief gives no reason"]
    return [] if "query" in record else ["a needed retrieval has no query"]


def result_rules(record: dict[str, Any]) -> list[str]:
    """Findings cite returned evidence only; outcomes match their findings."""
    returned = {item["id"] for item in record["evidence"]}
    problems = [
        f"finding cites {cited}, which was not returned"
        for finding in record["findings"]
        for cited in finding["evidence"]
        if cited not in returned
    ]
    if record["status"] == "supported" and not record["findings"]:
        problems.append("a supported result has no finding")
    if record["status"] in {"empty", "unavailable", "not-needed"} and record["findings"]:
        problems.append(f"a {record['status']} result reports findings")
    return problems


RULES: dict[str, Callable[[dict[str, Any]], list[str]]] = {
    "stex.igor.decision.v1": decision_rules,
    "stex.igor.association.v1": association_rules,
    "stex.igor.job.v1": job_rules,
    "stex.hermes.retrieval-brief.v1": brief_rules,
    "stex.hermes.retrieval-result.v1": result_rules,
}


def no_rules(_record: dict[str, Any]) -> list[str]:
    """Contracts whose schema is the whole rule."""
    return []


def validator_for(schema: dict[str, Any]) -> jsonschema.Draft202012Validator:
    """A 2020-12 validator after checking the schema itself is valid."""
    jsonschema.Draft202012Validator.check_schema(schema)
    return jsonschema.Draft202012Validator(schema, format_checker=jsonschema.FormatChecker())


# --- Tests ---------------------------------------------------------------------------------------


@pytest.mark.parametrize(("schema_id", "stem"), CONTRACTS.items())
def test_each_contract_is_valid_and_its_fixtures_behave_as_labelled(schema_id: str, stem: str) -> None:
    schema = load(schema_path(stem))
    assert schema["$id"] == schema_id
    assert schema["properties"]["schemaVersion"] == {"const": schema_id}
    validator = validator_for(schema)
    fixtures = load(fixtures_path(stem))
    assert fixtures["schema"] == schema_id
    rules = RULES.get(schema_id, no_rules)
    assert fixtures["valid"], "every contract has at least one valid fixture"
    for value in fixtures["valid"]:
        assert [error.message for error in validator.iter_errors(value)] == []
        assert rules(value) == []
    assert fixtures["invalid"], "every contract proves it refuses something"
    for case in fixtures["invalid"]:
        assert list(validator.iter_errors(case["value"])), f"the schema accepted: {case['why']}"
    for case in fixtures.get("ruleViolations", []):
        assert [error.message for error in validator.iter_errors(case["value"])] == [], case["why"]
        assert rules(case["value"]), f"the rule accepted: {case['why']}"


def objects(node: Any) -> Iterator[dict[str, Any]]:
    """Every schema object (with ``properties``) in a schema, depth-first."""
    if isinstance(node, dict):
        if "properties" in node:
            yield node
        for value in node.values():
            yield from objects(value)
    elif isinstance(node, list):
        for value in node:
            yield from objects(value)


@pytest.mark.parametrize("stem", CONTRACTS.values())
def test_every_record_in_the_contracts_is_closed(stem: str) -> None:
    for record in objects(load(schema_path(stem))):
        assert record.get("additionalProperties") is False, (
            f"{stem}: an object with properties {sorted(record['properties'])} is open"
        )


FORBIDDEN_TEXT = {"text", "source", "passage", "excerpt", "content", "message"}


@pytest.mark.parametrize(
    "stem", ["igor/job.v1", "hermes/retrieval-result.v1", "knowledge/event.v1", "hermes/retrieval-brief.v1"]
)
def test_no_contract_that_persists_or_relays_state_has_a_text_field(stem: str) -> None:
    for record in objects(load(schema_path(stem))):
        assert not FORBIDDEN_TEXT & set(record["properties"]), f"{stem} has a text-carrying field"


@pytest.mark.parametrize("stem", ["hermes/retrieval-brief.v1", "igor/decision-selection.v1"])
def test_the_actor_never_travels_in_a_model_or_browser_body(stem: str) -> None:
    assert "actor" not in load(schema_path(stem))["properties"]
