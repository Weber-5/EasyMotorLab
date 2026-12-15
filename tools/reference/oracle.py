"""Independent Cartesian AC terminal-voltage solution; no Rust formulas imported."""
import cmath
import json
import math
from pathlib import Path

import numpy as np
from scipy.optimize import root

BASE = Path(__file__).resolve().parents[2]


def read(rel):
    return json.loads((BASE / rel).read_text(encoding="utf-8"))


def solve_xy(model, case, field):
    motor = model["circuit"]
    v = case["line_voltage_v"] / math.sqrt(3)
    omega = 4 * math.pi * case["frequency_hz"] / model["winding"]["poles"]
    power = case["load_torque_nm"] * omega + motor["rotational_loss_w"]
    r, xd, xq = (motor[k] for k in ("r_s_ohm", "x_d_ohm", "x_q_ohm"))
    ef = motor["back_emf_v_per_a"] * field

    def residual(z):
        ir, ii, theta = z
        i = complex(ir, ii)
        q_hat = cmath.rect(1, -theta)
        # E' = V - (R+jXq)I must be collinear with E. Use the q axis projection.
        a = (v - (r + 1j * xq) * i) / q_hat
        em_error = a.real - ef + (xd - xq) * (i / q_hat).imag
        p_error = 3 * (v * ir - r * abs(i)**2) - power
        return np.array([em_error / v, a.imag / v, p_error / power])

    sol = root(residual, [power/(3*v), (ef-v)/xd, 0.15], tol=1e-12)
    if max(abs(residual(sol.x))) > 1e-10 or not (0 < sol.x[2] < math.pi/2):
        raise ValueError("No independent solution in the educational interval")
    return sol.x


def verify_series(series=None):
    model = read("assets/machines/sm4/machine.json")
    case = read("cases/sm4-vcurve.json")
    if series is None:
        series = read("cases/sm4-result.json")
    assert [p["field_a"] for p in series["points"]] == case["field_currents_a"]
    errors = []
    for point in series["points"]:
        z = solve_xy(model, case, point["field_a"])
        err = abs(z - [*point["vectors"]["current"], point["delta_rad"]])
        errors.append(err)
        if max(err) > 1e-8:
            raise ValueError(f"Current or angle differs at {point['field_a']} A")
    return np.max(errors, axis=0).tolist()


if __name__ == "__main__":
    print("max |ΔI_re| [A], |ΔI_im| [A], |Δδ| [rad]", verify_series())
