#include "recover.h"
#include <math.h>

int eml_recover_b(size_t n, size_t m, const double *node_A,
                  const uint32_t *elements, const double *grad_N, double *out_B) {
    if (!node_A || !elements || !grad_N || !out_B || !m || n < 3 ||
        m > SIZE_MAX / 6 / sizeof(double)) return -1;
    for (size_t e = 0; e < m; ++e) {
        double x = 0., y = 0.;
        for (size_t k = 0; k < 3; ++k) {
            const size_t idx = 3*e + k;
            const uint32_t nid = elements[idx];
            if (nid >= n) return -2;
            x += node_A[nid] * grad_N[2*idx + 1];
            y -= node_A[nid] * grad_N[2*idx];
        }
        if (!isfinite(x) || !isfinite(y)) return -3;
        out_B[2*e] = x;
        out_B[2*e + 1] = y;
    }
    return 0;
}
