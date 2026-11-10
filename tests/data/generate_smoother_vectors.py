"""Generate the shared oracle with an independent high-precision dense solve.

Run from the repository root: python tests/data/generate_smoother_vectors.py
No production smoother is imported. Decimal Gaussian elimination with partial
pivoting solves W + lambda D.T D; this deliberately does not use a band solver.
"""

import json
from decimal import Decimal, localcontext
from pathlib import Path


def median(values):
    ordered = sorted(values)
    middle = len(ordered) // 2
    return ordered[middle] if len(ordered) % 2 else sum(ordered[middle - 1:middle + 1]) / 2


def dense_fit(values, weights, penalty):
    n = len(values)
    matrix = [[Decimal(0) for _ in range(n)] for _ in range(n)]
    for i, weight in enumerate(weights):
        matrix[i][i] = weight
    for k in range(n - 2):
        for i, left in enumerate((1, -2, 1)):
            for j, right in enumerate((1, -2, 1)):
                matrix[k + i][k + j] += penalty * left * right
    rhs = [weight * value for weight, value in zip(weights, values)]
    for col in range(n):
        pivot = max(range(col, n), key=lambda row: abs(matrix[row][col]))
        matrix[col], matrix[pivot] = matrix[pivot], matrix[col]
        rhs[col], rhs[pivot] = rhs[pivot], rhs[col]
        for row in range(col + 1, n):
            factor = matrix[row][col] / matrix[col][col]
            for j in range(col + 1, n):
                matrix[row][j] -= factor * matrix[col][j]
            rhs[row] -= factor * rhs[col]
    result = [Decimal(0)] * n
    for row in reversed(range(n)):
        result[row] = (rhs[row] - sum(matrix[row][j] * result[j] for j in range(row + 1, n))) / matrix[row][row]
    return result


def expected(raw, damping, robust, factor=1, base_weights=None):
    with localcontext() as context:
        context.prec = 70
        values = [Decimal(str(value)) for value in raw]
        if len(values) < 3 or damping == 0:
            return raw.copy()
        pi = Decimal("3.1415926535897932384626433832795028841971693993751058209749445923078164")
        penalty = (Decimal(str(damping)) / (2 * pi)) ** 4 * factor
        base = [Decimal(str(value)) for value in (base_weights or [1] * len(values))]
        fitted = dense_fit(values, base, penalty)
        if robust and len(values) >= 5:
            for _ in range(3):
                residuals = [abs(value - fit) for value, fit in zip(values, fitted)]
                scale = Decimal("1.4826") * median(residuals)
                if scale <= Decimal("1e-9"):
                    break
                limit = Decimal("1.345") * scale
                weights = [weight * min(Decimal(1), limit / residual) if residual else weight
                           for weight, residual in zip(base, residuals)]
                fitted = dense_fit(values, weights, penalty)
        return [float(value) for value in fitted]


def main():
    series = {
        "empty": [], "one": [2.5], "two": [1, -3], "three": [1, 4, -2],
        "short": [0.2, 0.8, -0.4, 1.1],
        "constant": [3.25] * 17,
        "linear": [-1.5 + i * 0.125 for i in range(33)],
        "step-outliers": [0, 0.1, 0, -0.1, 0, 7, 0, 0, 2, 2.1, 2, 2, -5, 2, 2, 2, 2],
        "long": [((i * 17) % 23 - 11) / 16 + i / 64 + (3 if i == 31 else 0) for i in range(65)],
    }
    vectors = []
    for name, values in series.items():
        for damping in (0, 0.5, 10, 200):
            for robust in (False, True):
                vectors.append({"name": f"{name}-d{damping}-robust{int(robust)}", "values": values,
                                "damping": damping, "robust": robust,
                                "expected": expected(values, damping, robust)})
    for factor, weights in ((40, None), (1, [1, 0.2, 2, 1, 0.5, 1, 3, 1, 1])):
        for robust in (False, True):
            values = [0, 0.2, 0, 1, 6, 1, 1.2, 1, 1]
            vectors.append({"name": f"factor{factor}-weighted{int(weights is not None)}-robust{int(robust)}",
                            "values": values, "damping": 10, "robust": robust, "penaltyFactor": factor,
                            **({"weights": weights} if weights else {}),
                            "expected": expected(values, 10, robust, factor, weights)})
    for name in ("constant", "linear", "long"):
        for robust in (False, True):
            values = series[name]
            vectors.append({"name": f"{name}-large-label-robust{int(robust)}", "values": values,
                            "damping": 200, "penaltyFactor": 40, "robust": robust,
                            "expected": expected(values, 200, robust, 40)})
    payload = {
        "provenance": "Independent dense Gaussian elimination with partial pivoting in Python Decimal at 70 digits; W + lambda D.T D, explicit second-difference rows; no production implementation imported. Regenerate with tests/data/generate_smoother_vectors.py. Pi has 70 significant digits; outputs rounded to binary64 JSON numbers.",
        "contract": "lambda=(damping/(2*pi))^4*penaltyFactor (default 1); finite values, positive finite weights (default 1); damping 0 or length <3 returns a copy. robust=false by default; robust=true uses up to 3 Huber reweightings for length >=5, baseWeight*min(1,1.345*scale/abs(residual)), scale=1.4826*median(abs(residual)), stop at scale<=1e-9. No Hampel preprocessing. Absolute tolerance 1e-9.",
        "vectors": vectors,
    }
    Path(__file__).with_name("smoother-vectors.json").write_text(json.dumps(payload, indent=2) + "\n")


if __name__ == "__main__":
    main()
