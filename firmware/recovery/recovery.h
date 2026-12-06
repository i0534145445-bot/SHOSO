/* SPDX-License-Identifier: MIT */
#ifndef SHOSO_RECOVERY_H
#define SHOSO_RECOVERY_H
#include <stdint.h>
#define REC_FACTORY_ADDR 0x62060000u
#define REC_CANDIDATE_ADDR 0x63a00000u
#define REC_IMAGE_MAX 0x00380000u
#define REC_JOURNAL0 0x63d80000u
#define REC_JOURNAL1 0x63da0000u
#define REC_ERASE_SIZE 0x20000u
#define REC_PAGE_SIZE 2048u
#define REC_TICKET_A 0x53484131u
#define REC_TICKET_B 0x53484231u
#define REC_RUNNING_A 0x53484132u
#define REC_RUNNING_B 0x53484232u
#define REC_FORCE 0x53484631u
#define REC_FACTORY 0u
#define REC_PENDING 1u
#define REC_ATTEMPTED 2u
#define REC_CONFIRMED 3u
/* Operations return zero on success. A failed/torn operation must never be
 * reported as success. Two independently erasable blocks are mandatory. */
typedef struct {
    int (*read)(uint32_t, void *, uint32_t);
    int (*erase)(uint32_t, uint32_t);
    int (*write)(uint32_t, const void *, uint32_t);
} rec_io;
typedef struct {
    uint32_t magic, version, sequence, state, length, image_crc, reserved, crc;
} rec_record;
uint32_t rec_crc(uint32_t crc, const void *data, uint32_t length);
int rec_load(const rec_io *io, rec_record *record, int *slot);
int rec_invalidate(const rec_io *io);
int rec_stage(const rec_io *io, uint32_t length, uint32_t expected_crc);
int rec_confirm(const rec_io *io);
/* Returns 1 for candidate, 0 for immutable factory. ATTEMPTED is persisted
 * before returning candidate; a failed persistence always selects factory. */
int rec_select(const rec_io *io, uint32_t *length);
#endif
