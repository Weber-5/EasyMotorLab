"""Recompute EasyMotorLab report checks, independently of the application.

Usage: python tests/verify_exports.py report.json [report.csv]
"""
import argparse
import csv
import io
import json
import math
from pathlib import Path
import sys


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def finite(number):
    require(type(number) in (int, float) and math.isfinite(number), "missing or non-finite number")
    return number


def close(actual, expected, name, tolerance=1e-8):
    require(abs(actual - expected) <= tolerance, name + " mismatch")


def csv_value(row, key, value):
    if value is None:
        require(row[key] == "", key + " must be blank")
    else:
        require(float(row[key]) == finite(value), "CSV mismatch for " + key)


def electrical(data, csv_rows):
    records, metadata = data["records"], data["quantities"]
    family = data["machine"]["family"]
    identities = set()
    sequence = 0
    valid = 0
    for index, row in enumerate(records):
        require(row["sampleId"] not in identities and row["sequence"] > sequence, "sample identity")
        identities.add(row["sampleId"])
        sequence = row["sequence"]
        require(row["runId"] and row["solver"] and row["inputDigest"], "missing trace")
        require(row["valid"] or row["reason"], "missing failure reason")
        x, params = row["values"], row["input"]["params"]
        if csv_rows:
            c = csv_rows[index]
            require(c["采样标识"] == row["sampleId"] and c["输入摘要"] == row["inputDigest"], "CSV identity")
            require(c["质量"] == ("有效" if row["valid"] else "无效"), "CSV validity")
            require(c["失效原因"] == row["reason"], "CSV quality diagnostic")
            for key, spec in metadata.items():
                label = spec["label"] + " [" + spec["unit"] + "]"
                if label in c or (x and key in x):
                    csv_value(c, label, x.get(key) if x else None)
            for key, value in params.items():
                spec = data["inputDefinitions"][key]
                label = "设定·" + spec["label"] + " [" + spec["unit"] + "]"
                if isinstance(value, str):
                    require(c[label] == value, "CSV setting")
                else:
                    csv_value(c, label, value)
        if row["status"] != "success":
            require(not row["valid"] and x is None and row["vectors"] is None, "failed sample leaked values")
            continue
        for key, value in x.items():
            require(metadata[key]["unit"] and metadata[key]["direction"], "units or direction")
            finite(value)
        if row["valid"]:
            valid += 1
            for key, limit in row["ranges"].items():
                require(abs(x[key]) <= finite(limit), "accepted reading exceeds meter range")
        close(x["voltage"], params["voltage"], "voltage setting")
        if family != "tx":
            close(x["load"] * x["speed"] * math.tau / 60, x["shaftPower"], "shaft power", 1e-6)
            close(x["convertedPower"], x["shaftPower"] + x["rotLoss"], "mechanical balance", 1e-6)
        if family == "dc":
            require(not row["vectors"] and data["phasors"] is None, "unexpected AC vectors")
            close(x["voltage"] * x["current"], x["power"], "armature input", 1e-6)
            close(x["emf"] + params["ra"] * x["current"] + params["brush"], x["voltage"], "DC KVL")
            close(x["emf"] * x["current"], x["convertedPower"], "DC conversion", 1e-6)
            continue
        phasors = data["phasors"]
        require(phasors["coordinates"] == ["real", "imaginary"], "complex coordinates")
        v = {key: complex(finite(re), finite(im)) for key, (re, im) in row["vectors"].items()}
        close(x["frequency"], params["frequency"], "frequency")
        close(abs(v["I"]), x["current"], "current magnitude")
        phases = 1 if family == "tx" else 3
        require(phasors["phases"] == phases, "phase count")
        s = phases * v["U"] * v["I"].conjugate()
        close(s, complex(x["power"], x["reactive"]), "complex power", 1e-6)
        if family == "sm":
            close(v["I"], v["Id"] + v["Iq"], "dq current")
            close(v["U"], v["E"] + v["RaI"] + v["XdId"] + v["XqIq"], "synchronous KVL")
            close(x["power"], x["statorCopper"] + x["convertedPower"], "stator balance", 1e-6)
        elif family == "im":
            ns = 120 * x["frequency"] / params["poles"]
            close((ns - x["speed"]) / ns, x["slip"], "slip")
            close(v["I"], v["I0"] + v["I2"], "induction KCL")
            close(v["U"], v["R1I"] + v["X1I"] + v["Vg"], "induction KVL")
            close(x["slip"] * x["gapPower"], x["rotorCopper"], "rotor loss", 1e-6)
        elif family == "tx":
            close(v["I"], v["I0"] + v["I2p"], "transformer KCL")
            close(v["U"], v["R1I"] + v["X1I"] + v["R2I2"] + v["X2I2"] + v["U2p"], "transformer KVL")
            close(v["U2p"] * v["I2p"].conjugate(), v["U2"] * v["I2"].conjugate(), "referral", 1e-6)
            if "estimatedRfe" in x:
                close(x["branchVoltage"]**2 / x["estimatedRfe"], x["power"] - x["primaryCopper"], "core loss", 1e-6)
        else:
            raise ValueError("unknown family")
    return valid


def field(data, csv_rows):
    require("records" not in data and data["boundary"] == "outerAz0", "field provenance")
    samples, path = data["samples"], data["path"]
    count = path["count"]
    require(len(samples) == count + int(path.get("closed", False)), "path endpoint policy")
    circle = path["kind"] == "circle"
    if not circle:
        points = [complex(*p) for p in path["points"]]
        distances = [0]
        for a, b in zip(points, points[1:]):
            distances.append(distances[-1] + abs(b - a))
        segment = 0
    valid = 0
    for i, sample in enumerate(samples):
        if circle:
            sign = -1 if path["clockwise"] else 1
            station = path["startDeg"] + sign * 360 * i / count
            angle = math.radians(station)
            radial = complex(math.cos(angle), math.sin(angle))
            pos = path["radiusMm"] * radial
            direction = radial if path["component"] == "Br" else sign * 1j * radial
        else:
            station = distances[-1] * i / (count - 1)
            while segment + 2 < len(points) and station >= distances[segment + 1]:
                segment += 1
            tangent = points[segment + 1] - points[segment]
            tangent /= abs(tangent)
            pos = points[segment] + tangent * (station - distances[segment])
            direction = {"Bx": 1, "By": 1j, "Bt": tangent}[path["component"]]
        close(sample["station"], station, "station")
        close(complex(sample["xMm"], sample["yMm"]), pos, "path coordinates")
        if csv_rows:
            row = csv_rows[i]
            require(row["运行标识"] == data["runId"] and int(row["帧索引"]) == data["frameIndex"], "field identity")
            for key, label in (("az", "Az [Wb/m]"), ("bx", "Bx [T]"), ("by", "By [T]"),
                               ("value", "分量值 [T]"), ("xMm", "x [mm]"), ("yMm", "y [mm]")):
                csv_value(row, label, sample[key])
        if sample["value"] is None:
            require(all(sample[k] is None for k in ("az", "bx", "by", "cell", "tag")), "missing point")
            continue
        valid += 1
        require(0 <= sample["tag"] < len(data["zones"]), "invalid material zone")
        require(0 <= sample["cell"] < data["mesh"]["triangles"], "invalid cell")
        b = complex(finite(sample["bx"]), finite(sample["by"]))
        close((b * direction.conjugate()).real, finite(sample["value"]), "sample projection")
    if data.get("harmonic"):
        order = data["harmonic"]["order"]
        # Ignore the repeated closing point, where present.
        total = sum(finite(point["az"]) * complex(math.cos(order * math.radians(point["station"])),
                    math.sin(order * math.radians(point["station"]))) for point in samples[:count])
        peak = 2 * order * abs(total) / count / (path["radiusMm"] / 1000)
        close(peak, data["harmonic"]["peakT"], "Br Fourier amplitude")
    return valid


def verify(report, csv_text):
    require(report["schema"] == "eml.report.v1", "unknown schema")
    analysis = report["analysis"]
    require(analysis in ("steady", "field", "scan"), "analysis")
    rows = report["records" if analysis == "steady" else "samples"]
    require(rows, "empty report")
    csv_rows = None
    if csv_text is not None:
        csv_rows = list(csv.DictReader(io.StringIO(csv_text.lstrip("\ufeff"), newline="")))
        require(len(csv_rows) == len(rows), "CSV row count")
    valid = (electrical if analysis == "steady" else field)(report, csv_rows)
    print("PASS", analysis, "rows", len(rows), "valid", valid, "invalid/missing", len(rows) - valid)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", nargs="?", type=Path)
    parser.add_argument("csv", nargs="?", type=Path)
    parser.add_argument("--stdin", action="store_true", help="read a JSON envelope containing report and csv")
    args = parser.parse_args()
    try:
        if args.stdin:
            envelope = json.loads(sys.stdin.buffer.read())
            verify(envelope["report"], envelope.get("csv"))
        elif args.report:
            verify(json.loads(args.report.read_text(encoding="utf-8-sig")),
                   args.csv.read_bytes().decode("utf-8-sig") if args.csv else None)
        else:
            parser.error("provide a report")
    except (KeyError, ValueError, TypeError, ArithmeticError, IndexError, OSError, csv.Error) as error:
        print("FAIL", type(error).__name__, str(error)[:180], file=sys.stderr)
        sys.exit(1)
