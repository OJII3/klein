#!/usr/bin/env python3
"""Mechanical checks for Japanese prose against a style contract.

Reports errors the contract can act on (long sentences and paragraphs, broken
punctuation, formatting that Japanese manuscripts do not use) and advisories
that a revision pass should weigh (repeated endings, intensifiers, emotion
labels, abstract padding). Heuristics only: the style contract decides.

Usage:
    python3 check_prose.py manuscript/            # every .md and .txt below
    python3 check_prose.py manuscript/01.md --json
    python3 check_prose.py manuscript/ --strict   # exit 1 when errors exist
"""

from __future__ import annotations

import argparse
import json
import re
import statistics
import sys
from dataclasses import dataclass, field
from pathlib import Path

SENTENCE_END = "。！？!?…"
CLOSERS = "」』）)\"'"
OPENERS = "「『（(\"'"
PROSE_SUFFIXES = {".md", ".txt"}

INTENSIFIERS = ("とても", "非常に", "すごく", "かなり", "わりと", "ちょっと")
EMOTION_LABELS = (
    "悲しかった",
    "悲しい",
    "嬉しかった",
    "寂しかった",
    "怖かった",
    "恥ずかしかった",
    "悔しかった",
    "不安になった",
    "怒りを感じ",
    "悲しみを感じ",
    "喜びを感じ",
    "を感じた",
    "ような気がした",
    "ような気がする",
)
PADDING = (
    "という事実",
    "という点で",
    "ということだ",
    "のではないだろうか",
    "ではないだろうか",
    "ことができた",
    "することができ",
    "において",
    "に関して",
    "そして、",
    "しかし、",
    "また、",
    "つまり、",
    "要するに",
)

CJK = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uff66-\uff9f]")


@dataclass
class Finding:
    path: str
    line: int
    kind: str
    detail: str
    excerpt: str


@dataclass
class FileReport:
    path: str
    characters: int = 0
    sentences: int = 0
    dialogue_characters: int = 0
    paragraphs: int = 0
    longest_sentence: int = 0
    longest_paragraph: int = 0
    sentence_lengths: list[int] = field(default_factory=list)
    errors: list[Finding] = field(default_factory=list)
    advisories: list[Finding] = field(default_factory=list)
    counts: dict[str, int] = field(default_factory=dict)

    def bump(self, key: str, amount: int = 1) -> None:
        self.counts[key] = self.counts.get(key, 0) + amount


def split_sentences(paragraph: str) -> list[str]:
    sentences: list[str] = []
    current: list[str] = []
    index = 0
    while index < len(paragraph):
        character = paragraph[index]
        current.append(character)
        if character in SENTENCE_END:
            index += 1
            while index < len(paragraph) and paragraph[index] in SENTENCE_END + CLOSERS:
                current.append(paragraph[index])
                index += 1
            sentences.append("".join(current))
            current = []
            continue
        index += 1
    tail = "".join(current).strip()
    if tail:
        sentences.append(tail)
    return sentences


def normalize_ending(sentence: str) -> str:
    body = sentence.strip()
    while body and (body[-1] in SENTENCE_END + CLOSERS or body[-1].isspace()):
        body = body[:-1]
    return body[-1] if body else ""


def excerpt(text: str, limit: int = 32) -> str:
    text = text.strip()
    return text if len(text) <= limit else text[:limit] + "…"


def count_dialogue(text: str) -> int:
    depth = 0
    total = 0
    for character in text:
        if character in "「『":
            depth += 1
            continue
        if character in "」』" and depth > 0:
            depth -= 1
            continue
        if depth > 0:
            total += 1
    return total


def check_line(report: FileReport, line_number: int, paragraph: str) -> None:
    stripped = paragraph.strip()
    if not stripped:
        return

    for match in re.finditer(r"[、]{2,}|、。|。、|。。|!!|\?\?|！！\?\?|！！！", stripped):
        report.errors.append(
            Finding(report.path, line_number, "punctuation", f"repeated mark {match.group()!r}", excerpt(stripped))
        )

    for match in re.finditer(r"[、。！？](?=[,\.!?])|[,\.](?=[、。])", stripped):
        report.errors.append(
            Finding(report.path, line_number, "punctuation", "mixed width punctuation", excerpt(stripped))
        )

    for match in re.finditer(r"(?<=[\u3040-\u30ff\u4e00-\u9fff])[ 　](?=[\u3040-\u30ff\u4e00-\u9fff])", stripped):
        report.errors.append(
            Finding(report.path, line_number, "punctuation", "space inside Japanese text", excerpt(stripped))
        )

    if "..." in stripped or "．" in stripped:
        report.errors.append(
            Finding(report.path, line_number, "format", "ASCII ellipsis; use ……", excerpt(stripped))
        )
    for match in re.finditer(r"…+", stripped):
        if len(match.group()) % 2 != 0:
            report.errors.append(
                Finding(report.path, line_number, "format", f"odd ellipsis run ×{len(match.group())}", excerpt(stripped))
            )
    for match in re.finditer(r"—+", stripped):
        if len(match.group()) != 2:
            report.errors.append(
                Finding(report.path, line_number, "format", f"dash run ×{len(match.group())}; use ——", excerpt(stripped))
            )

    report.paragraphs += 1
    length = len(stripped)
    report.longest_paragraph = max(report.longest_paragraph, length)
    report.dialogue_characters += count_dialogue(stripped)
    report.characters += length

    sentences = split_sentences(stripped)
    report.sentences += len(sentences)
    endings: list[str] = []
    for sentence in sentences:
        size = len(sentence.strip())
        report.sentence_lengths.append(size)
        report.longest_sentence = max(report.longest_sentence, size)
        endings.append(normalize_ending(sentence))

    run_start = 0
    for index in range(1, len(endings) + 1):
        if index < len(endings) and endings[index] == endings[run_start] and endings[run_start]:
            continue
        run_length = index - run_start
        if run_length >= 3 and endings[run_start]:
            report.advisories.append(
                Finding(
                    report.path,
                    line_number,
                    "ending_run",
                    f"{run_length} sentences end with {endings[run_start]!r}",
                    excerpt(stripped),
                )
            )
        run_start = index

    for word in INTENSIFIERS:
        hits = stripped.count(word)
        if hits:
            report.bump(f"intensifier:{word}", hits)
    for word in EMOTION_LABELS:
        hits = stripped.count(word)
        if hits:
            report.advisories.append(
                Finding(report.path, line_number, "emotion_label", f"{word} ×{hits}", excerpt(stripped))
            )
    for word in PADDING:
        hits = stripped.count(word)
        if hits:
            report.advisories.append(
                Finding(report.path, line_number, "padding", f"{word} ×{hits}", excerpt(stripped))
            )


def check_file(path: Path, max_sentence: int, max_paragraph: int, window: int) -> FileReport:
    report = FileReport(str(path))
    for line_number, raw in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        check_line(report, line_number, raw)
        for sentence in split_sentences(raw.strip()):
            if len(sentence.strip()) > max_sentence:
                report.errors.append(
                    Finding(
                        str(path),
                        line_number,
                        "long_sentence",
                        f"{len(sentence.strip())} > {max_sentence}",
                        excerpt(sentence),
                    )
                )
        if len(raw.strip()) > max_paragraph:
            report.errors.append(
                Finding(
                    str(path),
                    line_number,
                    "long_paragraph",
                    f"{len(raw.strip())} > {max_paragraph}",
                    excerpt(raw),
                )
            )
    report.advisories = [
        finding
        for finding in report.advisories
        if not (finding.kind == "ending_run" and int(finding.detail.split()[0]) < window)
    ]
    return report


def collect(paths: list[str]) -> list[Path]:
    files: list[Path] = []
    for raw in paths:
        path = Path(raw).expanduser()
        if path.is_dir():
            files.extend(
                sorted(
                    child
                    for child in path.rglob("*")
                    if child.is_file() and child.suffix in PROSE_SUFFIXES
                )
            )
        elif path.is_file():
            files.append(path)
        else:
            raise SystemExit(f"check_prose: no such file or directory: {raw}")
    if not files:
        raise SystemExit("check_prose: no .md or .txt files found")
    return files


def as_dict(report: FileReport) -> dict[str, object]:
    lengths = report.sentence_lengths
    return {
        "path": report.path,
        "characters": report.characters,
        "sentences": report.sentences,
        "paragraphs": report.paragraphs,
        "dialogue_ratio": round(report.dialogue_characters / report.characters, 3)
        if report.characters
        else 0.0,
        "mean_sentence": round(statistics.fmean(lengths), 1) if lengths else 0.0,
        "sentence_sd": round(statistics.pstdev(lengths), 1) if lengths else 0.0,
        "longest_sentence": report.longest_sentence,
        "longest_paragraph": report.longest_paragraph,
        "errors": [finding.__dict__ for finding in report.errors],
        "advisories": [finding.__dict__ for finding in report.advisories],
        "counts": report.counts,
    }


def print_report(report: FileReport) -> None:
    lengths = report.sentence_lengths
    dialogue = report.dialogue_characters / report.characters if report.characters else 0.0
    mean = statistics.fmean(lengths) if lengths else 0.0
    sd = statistics.pstdev(lengths) if lengths else 0.0
    print(report.path)
    print(
        f"  chars {report.characters}  sentences {report.sentences}  paragraphs {report.paragraphs}"
        f"  dialogue {dialogue:.0%}  mean/sd {mean:.1f}/{sd:.1f}"
        f"  longest {report.longest_sentence}  paragraph {report.longest_paragraph}"
    )
    if report.counts:
        ranked = sorted(report.counts.items(), key=lambda item: (-item[1], item[0]))
        print("  style " + "  ".join(f"{name.split(':', 1)[-1]}×{count}" for name, count in ranked))
    for label, findings in (("error", report.errors), ("advise", report.advisories)):
        for finding in findings[:20]:
            print(f"  {label} line {finding.line}: {finding.kind} — {finding.detail} | {finding.excerpt}")
        if len(findings) > 20:
            print(f"  {label} … {len(findings) - 20} more")
    print()


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check Japanese prose for mechanical problems.")
    parser.add_argument("paths", nargs="+", help="files or directories of .md/.txt prose")
    parser.add_argument("--json", action="store_true", help="emit JSON instead of text")
    parser.add_argument("--strict", action="store_true", help="exit 1 when any error is found")
    parser.add_argument("--max-sentence", type=int, default=120)
    parser.add_argument("--max-paragraph", type=int, default=400)
    parser.add_argument("--ending-window", type=int, default=4)
    arguments = parser.parse_args(argv)

    reports = [
        check_file(path, arguments.max_sentence, arguments.max_paragraph, arguments.ending_window)
        for path in collect(arguments.paths)
    ]
    errors = sum(len(report.errors) for report in reports)
    advisories = sum(len(report.advisories) for report in reports)

    if arguments.json:
        print(
            json.dumps(
                {
                    "files": [as_dict(report) for report in reports],
                    "total_errors": errors,
                    "total_advisories": advisories,
                },
                ensure_ascii=False,
                indent=2,
            )
        )
    else:
        for report in reports:
            print_report(report)
        print(f"total: {errors} errors, {advisories} advisories in {len(reports)} files")

    if arguments.strict and errors:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
