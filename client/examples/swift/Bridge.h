#include <stdint.h>
#include <stddef.h>

// Synchronous, single owner. The reply stays valid until the next request.
// Copy output before returning from accept. No pointers survive this call.
typedef const uint8_t *(*Request)(void *context, size_t offset, size_t *length);
typedef void (*Accept)(void *context, const uint8_t *data, size_t length);
int32_t sidelit_probe_read(void *context, const char *path, const char *previous_hash,
                           int32_t pdf, Request request, Accept accept);
