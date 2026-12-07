#!/usr/bin/env python3
"""Gate a writing work before any prose is drafted.

Reads `<work>/design.md` by its field labels and `<work>/style.md` by its
banned list, and fails when a decision is missing. The gate exists so that drafting cannot paper over an
unsettled premise, frame, or scene card.

Usage:
    python3 check_design.py ~/writing/<work>
    python3 check_design.py ~/writing/<work>/design.md --json
    python3 check_design.py ~/writing/<work> --strict   # advisories also fail
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import dataclass
from pathlib import Path

SECTION = re.compile(r"^##\s+(.+?)\s*$")
SCENE = re.compile(r"^###\s+(.+?)\s*$")
FIELD = re.compile(r"^\s*(?:[-*]\s+)?(?:\*\*)?([A-Za-z][A-Za-z ]*?)(?:\*\*)?\s*:\s*(.*)$")
HEADING = re.compile(r"^#{1,6}\s+(.+?)\s*$")
PLACEHOLDERS = ("[?]", "TODO", "TBD", "未定", "FIXME")

AIM_FIELDS = ("reader", "length", "register", "arrival")
FRAME_FIELDS = ("person", "tense", "knowledge")
FRAME_ONE_OF = ("distance", "stance")
SCENE_FIELDS = ("where", "want", "obstacle", "change")


@dataclass
class Issue:
    file: str
    where: str
    message: str


def sections(text: str) -> dict[str, list[tuple[int, str]]]:
    """Split markdown into `## ` sections, keyed by lowercase heading."""
    found: dict[str, list[tuple[int, str]]] = {}
    current: str | None = None
    for number, line in enumerate(text.splitlines(), start=1):
        match = SECTION.match(line)
        if match:
            current = match.group(1).strip().lower()
            found.setdefault(current, [])
            continue
        if current is not None:
            found[current].append((number, line))
    return found


def fields(lines: list[tuple[int, str]]) -> dict[str, str]:
    parsed: dict[str, str] = {}
    for _, line in lines:
        match = FIELD.match(line)
        if not match:
            continue
        label = " ".join(match.group(1).split()).lower()
        value = match.group(2).strip().strip("`").strip()
        parsed.setdefault(label, value)
    return parsed


def scene_blocks(lines: list[tuple[int, str]]) -> list[tuple[str, dict[str, str]]]:
    blocks: list[tuple[str, dict[str, str]]] = []
    name: str | None = None
    body: list[tuple[int, str]] = []
    for number, line in lines:
        match = SCENE.match(line)
        if match:
            if name is not None:
                blocks.append((name, fields(body)))
            name = match.group(1).strip()
            body = []
            continue
        if name is not None:
            body.append((number, line))
    if name is not None:
        blocks.append((name, fields(body)))
    return blocks


def is_blank(value: str) -> bool:
    stripped = value.strip()
    return not stripped or stripped in {"-", "—", "…", "...", "・"}


def has_placeholder(value: str) -> bool:
    lowered = value.lower()
    return any(marker.lower() in lowered for marker in PLACEHOLDERS)


def check_aim(parsed: dict[str, str], failures: list[Issue]) -> None:
    aim = fields(parsed.get("aim", []))
    for label in AIM_FIELDS:
        if label not in aim:
            failures.append(Issue("design.md", f"Aim.{label.capitalize()}", "missing; add the label"))
        elif is_blank(aim[label]):
            failures.append(Issue("design.md", f"Aim.{label.capitalize()}", "empty; state the decision"))
        elif has_placeholder(aim[label]):
            failures.append(Issue("design.md", f"Aim.{label.capitalize()}", "unresolved placeholder"))
    length = aim.get("length", "")
    if length and not is_blank(length) and not re.search(r"\d", length):
        failures.append(Issue("design.md", "Aim.Length", "no character count; use digits, e.g. 12000"))


def check_frame(parsed: dict[str, str], failures: list[Issue]) -> None:
    frame = fields(parsed.get("frame", []))
    for label in FRAME_FIELDS:
        if label not in frame or is_blank(frame.get(label, "")):
            failures.append(Issue("design.md", f"Frame.{label.capitalize()}", "missing or empty; freeze it"))
        elif has_placeholder(frame.get(label, "")):
            failures.append(Issue("design.md", f"Frame.{label.capitalize()}", "unresolved placeholder"))
    if not any(not is_blank(frame.get(label, "")) for label in FRAME_ONE_OF):
        failures.append(
            Issue("design.md", "Frame", "set Distance: for fiction or Stance: for an essay")
        )


def check_scenes(parsed: dict[str, str], failures: list[Issue], advisories: list[Issue]) -> int:
    if "scenes" not in parsed:
        failures.append(Issue("design.md", "Scenes", "missing section; add scene cards"))
        return 0
    blocks = scene_blocks(parsed["scenes"])
    if not blocks:
        failures.append(Issue("design.md", "Scenes", "no `### ` scene card"))
        return 0
    for name, card in blocks:
        spot = f"Scenes / {name}"
        for label in SCENE_FIELDS:
            if label not in card or is_blank(card.get(label, "")):
                failures.append(Issue("design.md", f"{spot}.{label.capitalize()}", "missing or empty"))
            elif has_placeholder(card[label]):
                failures.append(Issue("design.md", f"{spot}.{label.capitalize()}", "unresolved placeholder"))
        if card.get("change") and card.get("obstacle") and card["change"].strip() == card["obstacle"].strip():
            advisories.append(Issue("design.md", f"{spot}.Change", "restates Obstacle; the scene may not turn"))
    return len(blocks)


def check_scene_budget(parsed: dict[str, str], scenes: int, advisories: list[Issue]) -> None:
    length = fields(parsed.get("aim", [])).get("length", "")
    digits = re.search(r"\d+", length.replace(",", ""))
    if not digits or scenes == 0:
        return
    target = int(digits.group())
    if target < 6000:
        return
    expected = max(1, round(target / 5000))
    if scenes < expected:
        advisories.append(
            Issue(
                "design.md",
                "Scenes",
                f"{scenes} card{'s' if scenes != 1 else ''} for {target} characters;"
                " expect about one per 3,000–5,000",
            )
        )


def check_style(path: Path, failures: list[Issue]) -> None:
    if not path.is_file():
        failures.append(Issue("style.md", "style.md", "missing; the style contract is required"))
        return
    text = path.read_text(encoding="utf-8")
    if len(text.strip()) < 120:
        failures.append(Issue("style.md", "style.md", "too thin; record length, endings, register, and banned moves"))
        return
    lines = text.splitlines()
    banned_at = None
    for index, line in enumerate(lines):
        match = HEADING.match(line)
        if match and "banned" in match.group(1).lower():
            banned_at = index
            break
    if banned_at is None:
        failures.append(Issue("style.md", "style.md", "no banned list; add a `## Banned` section"))
        return
    listed: list[str] = []
    for line in lines[banned_at + 1 :]:
        if HEADING.match(line):
            break
        if line.strip():
            listed.append(line)
    if len(listed) < 3:
        failures.append(Issue("style.md", "Banned", "fewer than three banned moves"))


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Gate a writing work before drafting prose.")
    parser.add_argument("path", help="work directory or design.md")
    parser.add_argument("--json", action="store_true", help="emit JSON instead of text")
    parser.add_argument("--strict", action="store_true", help="advisories also fail the gate")
    arguments = parser.parse_args(argv)

    target = Path(arguments.path).expanduser()
    design = target / "design.md" if target.is_dir() else target
    style = design.parent / "style.md"

    failures: list[Issue] = []
    advisories: list[Issue] = []
    scenes = 0

    if not design.is_file():
        failures.append(Issue("design.md", "design.md", "missing; write the design before drafting"))
    else:
        text = design.read_text(encoding="utf-8")
        parsed = sections(text)
        if "aim" not in parsed:
            failures.append(Issue("design.md", "Aim", "missing section; add reader, length, register, arrival"))
        else:
            check_aim(parsed, failures)
        if "frame" not in parsed:
            failures.append(Issue("design.md", "Frame", "missing section; freeze person, tense, distance"))
        else:
            check_frame(parsed, failures)
        scenes = check_scenes(parsed, failures, advisories)
        check_scene_budget(parsed, scenes, advisories)
        check_style(style, failures)

    failed = bool(failures) or (arguments.strict and bool(advisories))
    if arguments.json:
        print(
            json.dumps(
                {
                    "path": str(design.parent),
                    "scenes": scenes,
                    "failures": [issue.__dict__ for issue in failures],
                    "advisories": [issue.__dict__ for issue in advisories],
                    "passed": not failed,
                },
                ensure_ascii=False,
                indent=2,
            )
        )
    else:
        print(f"design gate: {design.parent}")
        for issue in failures:
            print(f"  fail {issue.file} {issue.where}: {issue.message}")
        for issue in advisories:
            print(f"  advise {issue.file} {issue.where}: {issue.message}")
        if not failures:
            print(f"  ok design.md: aim, frame, {scenes} scene card{'s' if scenes != 1 else ''}")
            print("  ok style.md: contract with banned moves")
        print("  result: " + ("FAIL — fix the design before drafting" if failed else "PASS — drafting may start"))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
