// Reuse version-tracked lists on a rapid return. The desktop checks foreign
// commits every two seconds; explicit invalidations bypass this window.
export const LOCAL_DATA_LIST_STALE_TIME_MS = 1_000;
