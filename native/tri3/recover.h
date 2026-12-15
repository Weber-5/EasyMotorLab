#pragma once
#include <stddef.h>
#include <stdint.h>
#ifdef _WIN32
#define EM_API __declspec(dllexport)
#else
#define EM_API
#endif
/* TRI3, CCW. node_A [n], elements [m,3], grad_N [m,3,2], out_B [m,2].
   Caller owns all contiguous buffers. Nonzero return invalidates the entire output. */
EM_API int eml_recover_b(size_t n, size_t m, const double *node_A,
                         const uint32_t *elements, const double *grad_N,
                         double *out_B);
