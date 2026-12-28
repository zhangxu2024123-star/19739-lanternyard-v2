#!/usr/bin/env python3
"""Lanternyard v2.0 verifier entry point (order 19739).

Usage (from the package root):
    python verifier/verify.py <candidate-workspace> [--json <report.json>]
                              [--log-dir <raw-log-dir>] [--name <label>]
                              [--renders-dir <chromium-render-dir>]

What it really runs (no mocks, no network):
  * frozen legacy baseline in the candidate:  node --test test/legacy_baseline.test.js
  * black-box contract suite on Node 22:      node --test verifier/tests/contract.test.cjs
  * real Chromium UI suite:                   node --test verifier/tests/ui.chromium.test.cjs

The UI suite uses the candidate's own Node host API bridged into the page as
window.lanternyard (the same narrow contract the Electron preload exposes).
It does NOT launch Electron.exe: the local Electron executable crashes before
app-ready, so the real-Electron window path is only checked via exported pure
functions and a fake electron module. See README.md / ENVIRONMENT.md.

Exit status: 0 = PASS, 1 = FAIL, 2 = runner/setup error.
Python 3.7+ is enough; Node.js 22.x must be on PATH (or NODE_EXE).
"""
import argparse
import datetime
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import time

ORDER = "19739"
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DEFAULT_REPORT_DIR = os.path.join(HERE, "reports")
DEFAULT_LOG_DIR = os.path.join(HERE, "reports", "logs")
DEFAULT_RENDER_DIR = os.path.join(HERE, "reports", "renders")

# Frozen starter files: a candidate must not edit the legacy regression file
# or the seed fixture (both hashes are also equal in initial/ and the reference).
FROZEN_FILES = {
    "test/legacy_baseline.test.js": "7bea5e23a2f03e271da6defe3b92cb759a04b8e31c6b1e82cc932a94bb4813ac",
    "src/data/seed-v1.json": "4080a6c3e844986daa81a06b9749eab6ceb43668860522eb079784a7d6e56c7f",
}
MIN_COUNTS = {"contract": 24, "ui": 6, "legacy": 13}
GROUP_TIMEOUT = {"contract": 180, "ui": 420, "legacy": 120}


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def rel(p):
    try:
        r = os.path.relpath(p, ROOT)
    except ValueError:
        return p
    return r.replace("\\", "/")


def sha256_file(p):
    h = hashlib.sha256()
    with open(p, "rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def resolve_node():
    exe = os.environ.get("NODE_EXE") or shutil.which("node") or "node"
    try:
        ver = subprocess.run([exe, "--version"], capture_output=True, text=True, timeout=20).stdout.strip()
    except Exception as exc:  # pragma: no cover
        return exe, None, str(exc)
    return exe, ver, None


def parse_tap(text):
    """Read the TAP summary node --test prints (last occurrence of each counter)."""
    out = {}
    for key in ("tests", "suites", "pass", "fail", "cancelled", "skipped", "todo", "duration_ms"):
        hits = re.findall(r"^#\s+" + key + r"\s+([0-9.]+)\s*$", text, flags=re.M)
        if hits:
            out[key] = float(hits[-1]) if key == "duration_ms" else int(hits[-1])
    out["notOkLines"] = [ln.strip() for ln in text.splitlines() if ln.startswith("not ok ")]
    errs = []
    for i, ln in enumerate(text.splitlines()):
        if ln.startswith("not ok "):
            # capture the next few meaningful lines (error/name/message)
            snippet = []
            for nxt in text.splitlines()[i + 1:i + 14]:
                s = nxt.strip()
                if s.startswith("error:") or s.startswith("name:") or s.startswith("message:"):
                    snippet.append(s[:500])
            if snippet:
                errs.append({"test": ln.strip()[:250], "detail": " | ".join(snippet)})
    out["failures"] = errs[:40]
    return out


def run_group(group, args, env, log_path, display):
    t0 = time.time()
    rec = {
        "group": group,
        "display": display,
        "exitCode": None,
        "timedOut": False,
        "durationSec": None,
        "counts": {},
        "pass": False,
        "reason": "",
        "log": rel(log_path),
    }
    try:
        proc = subprocess.run(
            args, cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            timeout=GROUP_TIMEOUT[group],
        )
        raw = proc.stdout or b""
        rec["exitCode"] = proc.returncode
    except subprocess.TimeoutExpired as exc:
        raw = exc.stdout or b""
        if isinstance(raw, str):
            raw = raw.encode("utf-8", "replace")
        rec["timedOut"] = True
        rec["reason"] = "timed out after %ss" % GROUP_TIMEOUT[group]
    except Exception as exc:  # pragma: no cover
        raw = ("runner error: %s" % exc).encode("utf-8", "replace")
        rec["reason"] = "runner error: %s" % exc
    text = raw.decode("utf-8", "replace").replace("\r\n", "\n")
    with open(log_path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)
    counts = parse_tap(text)
    rec["counts"] = {k: counts.get(k) for k in ("tests", "pass", "fail", "cancelled", "skipped", "todo", "duration_ms") if k in counts}
    rec["notOk"] = counts.get("notOkLines", [])
    rec["failures"] = counts.get("failures", [])
    rec["durationSec"] = round(time.time() - t0, 2)
    if not rec["timedOut"] and rec["exitCode"] is None:
        rec["reason"] = rec["reason"] or "no exit code"
        return rec
    if rec["timedOut"]:
        return rec
    tests = counts.get("tests", 0)
    passed = counts.get("pass", 0)
    failed = counts.get("fail", 0)
    ok = (rec["exitCode"] == 0 and tests >= MIN_COUNTS[group] and passed == tests and failed == 0)
    rec["pass"] = ok
    if not ok:
        if rec["exitCode"] != 0:
            rec["reason"] = "node --test exited %s (%s passed, %s failed of %s)" % (rec["exitCode"], passed, failed, tests)
        elif tests < MIN_COUNTS[group]:
            rec["reason"] = "only %s tests ran; expected at least %s" % (tests, MIN_COUNTS[group])
        else:
            rec["reason"] = "TAP summary not all-passing (%s/%s)" % (passed, tests)
    return rec


def probe_playwright():
    """Record the real playwright-core location/version, without touching a candidate."""
    info = {"playwrightCore": None, "version": None, "source": "not found"}
    cands = [
        os.environ.get("PW_CORE"),
        "D:/vueTemp/node/node_global/node_modules/openclaw/node_modules/playwright-core",
        os.path.join(os.environ.get("APPDATA") or "", "npm", "node_modules", "playwright-core"),
        os.path.join(os.environ.get("LOCALAPPDATA") or "", "npm-cache", "node_modules", "playwright-core"),
    ]
    for c in cands:
        if not c:
            continue
        pj = os.path.join(c, "package.json")
        if os.path.isfile(pj):
            try:
                with open(pj, "r", encoding="utf-8") as fh:
                    info["version"] = json.load(fh).get("version")
            except Exception:
                pass
            info["playwrightCore"] = c
            info["source"] = "found"
            return info
    return info


def probe_browser(node_exe, env, log_path):
    """Launch one throwaway real Chromium via the verifier's own _runtime.cjs to record engine info."""
    runtime = os.path.join(HERE, "tests", "_runtime.cjs")
    js = (
        "const r=require(process.argv[1]);"
        "(async()=>{const b=await r.launchBrowser();"
        "console.log('META='+JSON.stringify(b.__verifierMeta));"
        "const p=await b.newPage();console.log('UA='+await p.evaluate(()=>navigator.userAgent));"
        "await p.close();await b.close();})().catch(e=>{console.error(e&&e.stack||String(e));process.exit(1)});"
    )
    rec = {"ok": False, "meta": None, "userAgent": None, "log": rel(log_path)}
    try:
        proc = subprocess.run([node_exe, "-e", js, runtime], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=120)
        text = (proc.stdout or b"").decode("utf-8", "replace")
        with open(log_path, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
        for ln in text.splitlines():
            if ln.startswith("META="):
                try:
                    rec["meta"] = json.loads(ln[5:])
                except Exception:
                    pass
            elif ln.startswith("UA="):
                rec["userAgent"] = ln[3:]
        rec["ok"] = proc.returncode == 0 and rec["meta"] is not None
        rec["exitCode"] = proc.returncode
    except Exception as exc:
        rec["error"] = str(exc)
        try:
            with open(log_path, "w", encoding="utf-8", newline="\n") as fh:
                fh.write("chromium probe error: %s\n" % exc)
        except Exception:
            pass
    return rec


def main(argv=None):
    ap = argparse.ArgumentParser(description="Lanternyard v2.0 verifier for order 19739")
    ap.add_argument("candidate", nargs="?", default=None, help="candidate workspace directory (default: current directory; contains src/, renderer/, test/, electron/)")
    ap.add_argument("--json", dest="json_path", default=None, help="report JSON path (default verifier/reports/<name>.json)")
    ap.add_argument("--log-dir", dest="log_dir", default=None, help="raw log directory (default verifier/reports/logs)")
    ap.add_argument("--name", dest="name", default=None, help="label used for report/log/render file names")
    ap.add_argument("--renders-dir", dest="renders_dir", default=None, help="where Chromium screenshots for this candidate go")
    ap.add_argument("--skip-probe", action="store_true", help="skip the extra Chromium browser-version probe")
    args = ap.parse_args(argv)

    candidate = os.path.abspath(args.candidate if args.candidate else os.getcwd())
    if not os.path.isdir(candidate):
        sys.stderr.write("candidate workspace not found: %s\n" % candidate)
        return 2
    for need in ("src/host/api.js", "src/main/pricing.js", "renderer/index.html", "electron/main.js"):
        if not os.path.isfile(os.path.join(candidate, need)):
            sys.stderr.write("candidate is missing %s\n" % need)
            return 2
    name = args.name
    if not name:
        base = os.path.basename(candidate)
        name = os.path.basename(os.path.dirname(candidate)) if base.lower() == "workspace" else base
    name = re.sub(r"[^A-Za-z0-9_.-]+", "_", name).strip("_") or "candidate"

    report_dir = os.path.dirname(os.path.abspath(args.json_path)) if args.json_path else DEFAULT_REPORT_DIR
    log_dir = os.path.abspath(args.log_dir) if args.log_dir else DEFAULT_LOG_DIR
    renders_dir = os.path.abspath(args.renders_dir) if args.renders_dir else os.path.join(DEFAULT_RENDER_DIR, name)
    json_path = os.path.abspath(args.json_path) if args.json_path else os.path.join(report_dir, name + ".json")
    os.makedirs(report_dir, exist_ok=True)
    os.makedirs(log_dir, exist_ok=True)
    os.makedirs(renders_dir, exist_ok=True)

    started = now_iso()
    node_exe, node_version, node_err = resolve_node()
    base_env = dict(os.environ)
    base_env["LANTERNYARD_WS"] = candidate
    base_env["LANTERNYARD_RENDERS"] = renders_dir

    report = {
        "schema": "lanternyard-19739-verifier-report/1",
        "order": ORDER,
        "name": name,
        "startedAt": started,
        "finishedAt": None,
        "verifier": "verifier/verify.py",
        "candidate": rel(candidate),
        "node": {"executable": node_exe, "version": node_version, "error": node_err},
        "python": sys.version.split()[0],
        "platform": platform.platform(),
        "playwright": probe_playwright(),
        "rendersDir": rel(renders_dir),
        "verdict": "FAIL",
        "pass": False,
        "groups": {},
        "integrity": {"frozenFiles": [], "ok": False},
        "reasons": [],
    }
    if node_err or not node_version or not node_version.startswith("v22."):
        report["reasons"].append("Node.js 22 required; found %r" % node_version)
        report["finishedAt"] = now_iso()
        with open(json_path, "w", encoding="utf-8", newline="\n") as fh:
            json.dump(report, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
        print(json.dumps({"name": name, "verdict": "FAIL", "reasons": report["reasons"], "report": json_path}, ensure_ascii=False))
        return 1

    # ---- integrity gate: frozen legacy test + seed must be byte-identical to starter
    integrity_ok = True
    for relp, expected in FROZEN_FILES.items():
        p = os.path.join(candidate, relp.replace("/", os.sep))
        if not os.path.isfile(p):
            report["integrity"]["frozenFiles"].append({"path": relp, "exists": False, "sha256": None, "expected": expected, "ok": False})
            integrity_ok = False
            continue
        got = sha256_file(p)
        ok = got == expected
        integrity_ok = integrity_ok and ok
        report["integrity"]["frozenFiles"].append({"path": relp, "exists": True, "sha256": got, "expected": expected, "ok": ok})
    report["integrity"]["ok"] = integrity_ok
    if not integrity_ok:
        report["reasons"].append("frozen starter files changed (test/legacy_baseline.test.js or src/data/seed-v1.json)")

    # ---- run groups
    groups = {}

    # run_group runs with cwd=ROOT; the legacy baseline is relative to candidate, so it has its own runner with cwd=candidate.
    def run_legacy():
        t0 = time.time()
        lp = os.path.join(log_dir, name + ".legacy.log")
        rec = {"group": "legacy", "display": "node --test test/legacy_baseline.test.js  (cwd=candidate workspace)",
               "exitCode": None, "timedOut": False, "durationSec": None, "counts": {}, "pass": False,
               "reason": "", "log": rel(lp)}
        try:
            proc = subprocess.run([node_exe, "--test", "test/legacy_baseline.test.js"], cwd=candidate, env=base_env,
                                  stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=GROUP_TIMEOUT["legacy"])
            raw = proc.stdout or b""
            rec["exitCode"] = proc.returncode
        except subprocess.TimeoutExpired as exc:
            raw = exc.stdout or b""
            if isinstance(raw, str):
                raw = raw.encode("utf-8", "replace")
            rec["timedOut"] = True
        text = raw.decode("utf-8", "replace").replace("\r\n", "\n")
        with open(lp, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
        counts = parse_tap(text)
        rec["counts"] = {k: counts.get(k) for k in ("tests", "pass", "fail", "cancelled", "skipped", "todo", "duration_ms") if k in counts}
        rec["notOk"] = counts.get("notOkLines", [])
        rec["failures"] = counts.get("failures", [])
        rec["durationSec"] = round(time.time() - t0, 2)
        ok = (not rec["timedOut"] and rec["exitCode"] == 0 and counts.get("tests", 0) >= MIN_COUNTS["legacy"]
              and counts.get("pass", 0) == counts.get("tests", 0) and counts.get("fail", 0) == 0)
        rec["pass"] = ok
        if not ok:
            rec["reason"] = "legacy baseline not all-passing (exit=%s, %s passed of %s)" % (
                rec["exitCode"], counts.get("pass"), counts.get("tests"))
        return rec
    groups["legacy"] = run_legacy()
    groups["contract"] = run_group(
        "contract", [node_exe, "--test", "verifier/tests/contract.test.cjs"], base_env,
        os.path.join(log_dir, name + ".contract.log"),
        "LANTERNYARD_WS=<candidate> node --test verifier/tests/contract.test.cjs",
    )
    groups["ui"] = run_group(
        "ui", [node_exe, "--test", "verifier/tests/ui.chromium.test.cjs"], base_env,
        os.path.join(log_dir, name + ".ui.log"),
        "LANTERNYARD_WS=<candidate> LANTERNYARD_RENDERS=<renders> node --test verifier/tests/ui.chromium.test.cjs",
    )
    report["groups"] = groups

    if not args.skip_probe:
        report["browser"] = probe_browser(node_exe, base_env, os.path.join(log_dir, name + ".chromium-probe.log"))
    else:
        report["browser"] = {"ok": None, "skipped": True}

    # ---- verdict
    reasons = list(report["reasons"])
    for gname in ("legacy", "contract", "ui"):
        g = groups[gname]
        if not g["pass"]:
            reasons.append("%s: %s" % (gname, g["reason"] or "failed"))
    all_pass = integrity_ok and all(groups[g]["pass"] for g in ("legacy", "contract", "ui"))
    report["pass"] = bool(all_pass)
    report["verdict"] = "PASS" if all_pass else "FAIL"
    report["reasons"] = reasons
    report["finishedAt"] = now_iso()
    report["summaryLine"] = "contract %s/%s | ui %s/%s | legacy baseline %s/%s | frozen files %s | verdict %s" % (
        groups["contract"]["counts"].get("pass"), groups["contract"]["counts"].get("tests"),
        groups["ui"]["counts"].get("pass"), groups["ui"]["counts"].get("tests"),
        groups["legacy"]["counts"].get("pass"), groups["legacy"]["counts"].get("tests"),
        "unchanged" if integrity_ok else "CHANGED", report["verdict"])

    # combined raw log, chronological order: integrity, legacy, contract, ui, probe
    combined = os.path.join(log_dir, name + ".log")
    with open(combined, "w", encoding="utf-8", newline="\n") as fh:
        fh.write("Lanternyard 19739 verification raw log\n")
        fh.write("name: %s\ncandidate: %s\nstarted: %s\nnode: %s\n\n" % (name, candidate, started, node_version))
        fh.write("=== frozen starter files integrity ===\n")
        for f in report["integrity"]["frozenFiles"]:
            fh.write("%s  %s  expected=%s  ok=%s\n" % (f["sha256"], f["path"], f["expected"], f["ok"]))
        for gname in ("legacy", "contract", "ui"):
            fh.write("\n\n===== %s : %s =====\nexitCode=%s timedOut=%s pass=%s\n\n" % (
                gname, groups[gname]["display"], groups[gname]["exitCode"], groups[gname]["timedOut"], groups[gname]["pass"]))
            try:
                with open(os.path.join(log_dir, name + "." + gname + ".log"), "r", encoding="utf-8", errors="replace") as src:
                    fh.write(src.read())
            except Exception as exc:
                fh.write("<missing log: %s>\n" % exc)
        fh.write("\n\n===== chromium probe =====\n%s\n" % json.dumps(report.get("browser", {}), ensure_ascii=False))
    report["log"] = rel(combined)
    report["reportPath"] = rel(json_path)

    with open(json_path, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=2)
        fh.write("\n")

    print(json.dumps({
        "name": name, "verdict": report["verdict"],
        "contract": report["groups"]["contract"]["counts"], "ui": report["groups"]["ui"]["counts"],
        "legacy": report["groups"]["legacy"]["counts"],
        "integrity": integrity_ok, "reasons": reasons,
        "report": json_path, "log": combined, "renders": renders_dir,
    }, ensure_ascii=False))
    return 0 if all_pass else 1


if __name__ == "__main__":
    sys.exit(main())
