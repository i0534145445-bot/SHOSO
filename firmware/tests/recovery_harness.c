/* SPDX-License-Identifier: MIT */
#include "recovery.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
static unsigned char blocks[2][REC_ERASE_SIZE], image[8192];
static int cut = -1, written, read_fail, erase_fail;
static int rd(uint32_t addr, void *buf, uint32_t n)
{
    if (read_fail) return -1;
    if (addr >= REC_CANDIDATE_ADDR && addr + n <= REC_CANDIDATE_ADDR + sizeof image) {
        memcpy(buf, image + addr - REC_CANDIDATE_ADDR, n); return 0;
    }
    for (int i=0;i<2;i++) {
        uint32_t base = i ? REC_JOURNAL1 : REC_JOURNAL0;
        if (addr >= base && addr + n <= base + REC_ERASE_SIZE) {
            memcpy(buf, blocks[i]+addr-base,n); return 0;
        }
    }
    assert(0); return -1;
}
static int er(uint32_t addr, uint32_t n)
{
    assert(n == REC_ERASE_SIZE);
    assert(addr == REC_JOURNAL0 || addr == REC_JOURNAL1);
    if (erase_fail) return -1;
    memset(blocks[addr == REC_JOURNAL1],255,n); return 0;
}
static int wr(uint32_t addr, const void *buf, uint32_t n)
{
    const unsigned char *p=buf;
    unsigned char *dest=blocks[addr == REC_JOURNAL1];
    assert(addr==REC_JOURNAL0 || addr==REC_JOURNAL1);
    assert(n==REC_PAGE_SIZE);
    for (uint32_t i=0;i<n;i++) {
        if (cut >= 0 && written++ == cut) return -1;
        assert((dest[i] & p[i]) == p[i]); dest[i]=p[i];
    }
    return 0;
}
static const rec_io io={rd,er,wr};
static uint32_t crc(void) {return rec_crc(~0u,image,sizeof image)^~0u;}
static void fresh(void)
{
    uint32_t sp=0x20050000,pc=0x10000101;
    memset(blocks,255,sizeof blocks);
    for(unsigned i=0;i<sizeof image;i++)image[i]=(unsigned char)(i*31);
    memcpy(image,&sp,4);memcpy(image+4,&pc,4);
    cut=-1;written=0;read_fail=erase_fail=0;
}
static void pending(void) { assert(!rec_invalidate(&io)); assert(!rec_stage(&io,sizeof image,crc())); }
int main(void)
{
    uint32_t len; rec_record r; int slot;
    fresh();assert(!rec_select(&io,&len));assert(rec_confirm(&io));
    pending();assert(rec_select(&io,&len)==1 && len==sizeof image);
    assert(!rec_select(&io,&len)); /* unconfirmed reboot, persistent fallback */
    assert(!rec_select(&io,&len));
    pending();assert(rec_select(&io,&len)==1);assert(!rec_confirm(&io));
    assert(rec_select(&io,&len)==1); /* confirmed survives cold-reset model */
    image[500]^=1;assert(!rec_select(&io,&len)); /* flash corruption */
    fresh();assert(rec_stage(&io,sizeof image,crc()^1));
    assert(rec_stage(&io,0,0));assert(rec_stage(&io,REC_IMAGE_MAX+1,0));
    image[4]&=0xfe;assert(rec_stage(&io,sizeof image,crc())); /* non-Thumb */
    fresh();pending();read_fail=1;assert(!rec_select(&io,&len));
    read_fail=0;erase_fail=1;assert(!rec_select(&io,&len));
    /* Cut every byte of each metadata page program. A cut never licenses an
     * unrecorded trial or destroys the last completed durable record. */
    for(int at=0;at<=(int)REC_PAGE_SIZE;at++) {
        fresh();pending();cut=at;written=0;
        int chosen=rec_select(&io,&len);
        cut=-1;
        if(chosen) assert(!rec_select(&io,&len));
        else {
            assert(!rec_load(&io,&r,&slot));
            assert(r.state==REC_PENDING || r.state==REC_ATTEMPTED);
        }
        fresh();pending();assert(rec_select(&io,&len));
        cut=at;written=0;int confirmed=rec_confirm(&io);cut=-1;
        assert(!rec_load(&io,&r,&slot));
        assert(r.state==REC_ATTEMPTED || r.state==REC_CONFIRMED);
        if(!confirmed) assert(r.state==REC_CONFIRMED);
        fresh();pending();assert(rec_select(&io,&len));assert(!rec_confirm(&io));
        cut=at;written=0;int invalidated=rec_invalidate(&io);cut=-1;
        assert(!rec_load(&io,&r,&slot));
        assert(r.state==REC_FACTORY || r.state==REC_CONFIRMED);
        if(!invalidated) assert(r.state==REC_FACTORY);
        fresh();assert(!rec_invalidate(&io));cut=at;written=0;
        int staged=rec_stage(&io,sizeof image,crc());cut=-1;
        assert(!rec_load(&io,&r,&slot));
        assert(r.state==REC_FACTORY || r.state==REC_PENDING);
        if(!staged) assert(r.state==REC_PENDING);
    }
    /* Every single-bit mutation in the newest record must either retain a
     * valid older safe state or fall back; it must never invent confirmation. */
    for(unsigned bit=0;bit<sizeof(rec_record)*8;bit++) {
        fresh();pending();assert(rec_select(&io,&len));
        assert(!rec_load(&io,&r,&slot));
        blocks[slot][bit/8]^=(1u<<(bit%8));
        assert(!rec_load(&io,&r,&slot));assert(r.state!=REC_CONFIRMED);
    }
    printf("PASS: lifecycle, read/erase failure, vector/CRC bounds, 8196 torn-page cases, 256 bit mutations\n");
    return 0;
}
