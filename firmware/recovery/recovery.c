/* SPDX-License-Identifier: MIT */
#include "recovery.h"
#include <string.h>
#include <stddef.h>
#define MAGIC 0x52454331u
uint32_t rec_crc(uint32_t crc, const void *data, uint32_t length)
{
    const uint8_t *p = data;
    while (length--) {
        unsigned bit;
        crc ^= *p++;
        for (bit = 0; bit < 8; ++bit)
            crc = (crc >> 1) ^ (0xedb88320u & (0u - (crc & 1u)));
    }
    return crc;
}
static int valid(const rec_record *r)
{
    return r->magic == MAGIC && r->version == 1 && r->sequence != 0 &&
        r->reserved == 0 && r->state <= REC_CONFIRMED &&
        (r->state == REC_FACTORY || (r->length >= 8 && r->length <= REC_IMAGE_MAX)) &&
        (rec_crc(~0u, r, offsetof(rec_record, crc)) ^ ~0u) == r->crc;
}
int rec_load(const rec_io *io, rec_record *out, int *slot)
{
    rec_record a, b;
    int ar = io->read(REC_JOURNAL0, &a, sizeof a);
    int br = io->read(REC_JOURNAL1, &b, sizeof b);
    int av = !ar && valid(&a), bv = !br && valid(&b);
    memset(out, 0, sizeof *out);
    *slot = -1;
    /* A read failure is not an empty journal. Never select a stale candidate
     * from the other block if the latest state cannot be read. */
    if (ar || br) return -1;
    if (!av && !bv) return 0;
    if (av && bv && a.sequence == b.sequence && memcmp(&a, &b, sizeof a)) return -1;
    if (av && (!bv || a.sequence >= b.sequence)) { *out = a; *slot = 0; }
    else { *out = b; *slot = 1; }
    return 0;
}
static int save(const rec_io *io, rec_record *r, int old_slot)
{
    uint8_t page[REC_PAGE_SIZE];
    rec_record check;
    uint32_t addr = old_slot == 0 ? REC_JOURNAL1 : REC_JOURNAL0;
    if (r->sequence == UINT32_MAX) return -1; /* fail closed, never wrap */
    r->magic = MAGIC; r->version = 1; ++r->sequence; r->reserved = 0;
    r->crc = rec_crc(~0u, r, offsetof(rec_record, crc)) ^ ~0u;
    memset(page, 0xff, sizeof page);
    memcpy(page, r, sizeof *r);
    if (io->erase(addr, REC_ERASE_SIZE) || io->write(addr, page, sizeof page) ||
        io->read(addr, &check, sizeof check) || memcmp(&check, r, sizeof check)) return -1;
    return 0;
}
static int image_valid(const rec_io *io, const rec_record *r)
{
    uint8_t buf[512];
    uint32_t offset, crc = ~0u, sp, pc;
    if (r->length < 8 || r->length > REC_IMAGE_MAX) return 0;
    if (io->read(REC_CANDIDATE_ADDR, buf, 8)) return 0;
    memcpy(&sp, buf, 4); memcpy(&pc, buf + 4, 4);
    if ((sp & 7u) || !((sp > 0x20000000u && sp <= 0x20080000u) ||
                         (sp > 0x60000000u && sp <= 0x60800000u)) ||
        !(pc & 1u) || pc < 0x10000001u || pc >= 0x10000000u + r->length) return 0;
    for (offset = 0; offset < r->length;) {
        uint32_t n = r->length - offset;
        if (n > sizeof buf) n = sizeof buf;
        if (io->read(REC_CANDIDATE_ADDR + offset, buf, n)) return 0;
        crc = rec_crc(crc, buf, n); offset += n;
    }
    return (crc ^ ~0u) == r->image_crc;
}
int rec_invalidate(const rec_io *io)
{
    rec_record r; int slot;
    if (rec_load(io, &r, &slot)) return -1;
    r.state = REC_FACTORY; r.length = 0; r.image_crc = 0;
    return save(io, &r, slot);
}
int rec_stage(const rec_io *io, uint32_t length, uint32_t expected_crc)
{
    rec_record r; int slot;
    if (rec_load(io, &r, &slot) || r.state != REC_FACTORY) return -1;
    r.length = length; r.image_crc = expected_crc;
    if (!image_valid(io, &r)) return -1;
    r.state = REC_PENDING;
    return save(io, &r, slot);
}
int rec_confirm(const rec_io *io)
{
    rec_record r; int slot;
    if (rec_load(io, &r, &slot)) return -1;
    if (r.state == REC_CONFIRMED) return 0;
    if (r.state != REC_ATTEMPTED || !image_valid(io, &r)) return -1;
    r.state = REC_CONFIRMED;
    return save(io, &r, slot);
}
int rec_select(const rec_io *io, uint32_t *length)
{
    rec_record r; int slot;
    *length = 0;
    if (rec_load(io, &r, &slot)) return 0;
    if ((r.state == REC_PENDING || r.state == REC_CONFIRMED) && image_valid(io, &r)) {
        if (r.state == REC_PENDING) {
            r.state = REC_ATTEMPTED;
            if (save(io, &r, slot)) return 0;
        }
        *length = r.length;
        return 1;
    }
    /* Rejection is persistent, including across total battery loss. */
    if (r.state != REC_FACTORY) (void)rec_invalidate(io);
    return 0;
}
