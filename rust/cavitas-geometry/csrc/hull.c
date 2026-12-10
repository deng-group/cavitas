/* One 3-d convex hull through Qhull, read out as scipy.spatial.ConvexHull reads it.
 *
 * scipy 1.18.0 runs `qhull i Qt` for a ConvexHull of 3-d points (`_qhull.pyx`, `_Qhull.__init__`), triangulates
 * (`_Qhull.triangulate`, a no-op once `Qt` has), and walks `qh->facet_list` in order, taking each facet's vertices
 * as point ids and its normal (`get_simplex_facet_array`). This file does the same with the same Qhull
 * (`../qhull_r`, scipy's vendored copy), so the simplices and normals are the ones scipy hands back.
 */
#include <stdio.h>
#include <stdlib.h>
#include "qhull_ra.h"

#ifdef _WIN32
#define NULL_DEVICE "NUL"
#else
#define NULL_DEVICE "/dev/null"
#endif

#ifdef _MSC_VER
#define THREAD_LOCAL __declspec(thread)
#else
#define THREAD_LOCAL _Thread_local
#endif

/* Writes the hull's triangles as point indices (three a facet) and their outward normals (three a facet).
 * Returns the number of facets, -1 when Qhull refuses the points (flat, too few, or a facet that is not a triangle,
 * as scipy raises QhullError), or -2 when more than `capacity` facets would be written. */
int cavitas_hull(double *points, int count, int *faces, double *normals, int capacity) {
    static THREAD_LOCAL FILE *sink = NULL;
    if (!sink) {
        sink = fopen(NULL_DEVICE, "w");
        if (!sink)
            return -1;
    }
    qhT *qh = (qhT *)malloc(sizeof(qhT));
    if (!qh)
        return -1;
    qh_zero(qh, sink);
    char options[] = "qhull i Qt";
    int found = -1;
    if (!qh_new_qhull(qh, 3, count, points, False, options, NULL, sink)) {
        qh_triangulate(qh);
        found = 0;
        for (facetT *facet = qh->facet_list; facet && facet->next; facet = facet->next) {
            if (!facet->simplicial && (qh_setsize(qh, facet->vertices) != 3 || qh_setsize(qh, facet->neighbors) != 3)) {
                found = -1;
                break;
            }
            if (found == capacity) {
                found = -2;
                break;
            }
            for (int i = 0; i < 3; i++) {
                faces[3 * found + i] = qh_pointid(qh, ((vertexT *)facet->vertices->e[i].p)->point);
                normals[3 * found + i] = facet->normal[i];
            }
            found++;
        }
    }
    int curlong, totlong;
    qh_freeqhull(qh, qh_ALL);
    qh_memfreeshort(qh, &curlong, &totlong);
    free(qh);
    return found;
}
